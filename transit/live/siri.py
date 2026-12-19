"""Server-only SIRI 2.8 stop monitor. No transport credentials belong in the APK.

Pass the exact ministry-issued HTTPS URL ending in /2.8/xml and its key via
environment variables. No public listener or deployment is enabled by this file.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import OrderedDict
from datetime import date, datetime

MAX_BYTES = 2 * 1024 * 1024
AGE_LIMIT = 120
CACHE_SECONDS = 15
STOP = re.compile(r"[0-9]{1,8}")


class Unavailable(Exception):
    """No usable prediction. Retain the scheduled time and its original label."""


def timestamp(value):
    if not isinstance(value, str):
        raise ValueError("Missing timestamp")
    value = datetime.fromisoformat(value.strip())
    if value.tzinfo is None:
        raise ValueError("Ambiguous timestamp")
    return int(value.timestamp())


def text(node, path):
    return (node.findtext(path) or "").strip()


def parse(data: bytes, stop: str, now: int):
    if not STOP.fullmatch(stop) or not data or len(data) > MAX_BYTES:
        raise Unavailable("Invalid input")
    try:
        source = data.decode("utf-8-sig")
        if "<!" in source.upper() or "\x00" in source:
            raise ValueError("Unsupported XML directives")
        root = ET.fromstring(source)
        for node in root.iter():
            node.tag = node.tag.split("}")[-1]
        delivery = root.find(".//StopMonitoringDelivery")
        if delivery is None or text(delivery, "Status").lower() not in ("true", "1"):
            raise ValueError("No successful delivery")
        observed = timestamp(text(delivery, "ResponseTimestamp"))
        if observed < now - AGE_LIMIT or observed > now + 30:
            raise ValueError("Expired delivery")
        valid = text(delivery, "ValidUntil")
        expires = min(observed + AGE_LIMIT, timestamp(valid) if valid else observed + AGE_LIMIT)
        if expires <= now:
            raise ValueError("Expired delivery")
    except (ValueError, ET.ParseError, OverflowError) as exc:
        raise Unavailable("Rejected SIRI response") from exc

    rows = {}
    for visit in delivery.findall("MonitoredStopVisit"):
        if text(visit, "MonitoringRef") != stop:
            continue
        journey = visit.find("MonitoredVehicleJourney")
        if journey is None or text(journey, "Monitored").lower() in ("false","0"):
            continue
        call = journey.find("MonitoredCall")
        if call is None or text(call,"StopPointRef") not in ("",stop):
            continue
        frame = "FramedVehicleJourneyRef/"
        trip = text(journey,frame+"DatedVehicleJourneyRef")
        line = text(journey,"PublishedLineName")
        route = text(journey,"LineRef")
        if not re.fullmatch("[0-9]{1,20}",trip) or not route or not line:
            continue
        try:
            service = date.fromisoformat(text(journey,frame+"DataFrameRef")).isoformat()
            eta = timestamp(text(call,"ExpectedArrivalTime"))
            recorded = timestamp(text(visit,"RecordedAtTime"))
        except (ValueError, OverflowError):
            continue
        if not now-AGE_LIMIT <= recorded <= now+30 or not now-30 <= eta <= now+4*3600:
            continue
        key = (service,trip,route)
        if key in rows and rows[key]["recorded"] >= recorded:
            continue
        # Vehicle identifiers and passenger data are never returned. Geolocation is
        # deliberately omitted until operator terms and rail coverage are verified.
        rows[key] = dict(trip=trip,service=service,route=route,line=line[:40],
                         recorded=recorded,arrival=eta,expires=min(expires,recorded+AGE_LIMIT))
    return dict(stop=stop,observed=observed,expires=expires,
                visits=sorted(rows.values(),key=lambda v:v["arrival"]))


def prediction(feed, *, stop, line, route, journey, service, now):
    """Require the exact dated journey mapping. Never infer cancellations from silence."""
    if (not feed or feed["stop"] != stop or feed["expires"] <= now or not journey
            or not service or not route):
        return None
    rows = [v for v in feed["visits"]
            if v["trip"] == journey and v["line"] == line and v["route"] == route
            and v["service"] == service and v["expires"] > now and v["arrival"] >= now]
    return rows[0]["arrival"] if len(rows) == 1 else None


def transfer_margin(first_arrival, next_departure, walk_seconds, required_seconds):
    """Do not infer delay risk from stale or unmatched observations."""
    if first_arrival is None or next_departure is None:
        return None
    if walk_seconds < 0 or required_seconds < 0:
        raise ValueError("Invalid transfer policy")
    margin = next_departure - first_arrival - walk_seconds
    return {"remaining": margin, "belowMinimum": margin < required_seconds}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise Unavailable("Unexpected provider redirect")


def download(stop):
    endpoint = os.environ.get("SIRI_SM_XML_URL","")
    key = os.environ.get("SIRI_SM_KEY","")
    url = urllib.parse.urlsplit(endpoint)
    if (not key or url.scheme != "https" or not url.hostname or url.username or url.password
            or url.query or url.fragment or not url.path.endswith("/2.8/xml")):
        raise Unavailable("Provider not configured")
    if not STOP.fullmatch(stop):
        raise ValueError("Invalid stop code")
    # Never return/log raw URL or transport errors containing a provider key.
    try:
        req = urllib.request.Request(endpoint+"?"+urllib.parse.urlencode({"Key":key,"MonitoringRef":stop}),
                                     headers={"Accept":"application/xml","Accept-Encoding":"identity"})
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=7) as response:
            if response.status != 200:
                raise Unavailable("Upstream failure")
            return response.read(MAX_BYTES+1)
    except Exception:
        raise Unavailable("Provider request failed") from None


class Monitor:
    """Small per-process cache and request budget for a private staging service."""
    def __init__(self, fetch=download, clock=time.time):
        self.fetch = fetch
        self.clock = clock
        self.cache = OrderedDict()
        self.lock = threading.Lock()
        self.next_allowed = 0

    def get(self,stop):
        if not STOP.fullmatch(stop):
            raise ValueError("Invalid stop code")
        with self.lock:
            now = self.clock()
            cached = self.cache.get(stop)
            if cached and now < cached[0]:
                feed = cached[1]
                return {**feed,"visits":[v for v in feed["visits"] if v["expires"]>now and v["arrival"]>=now]}
            if now < self.next_allowed:
                raise Unavailable("Rate limit")
            self.next_allowed = now + 1
            payload = self.fetch(stop)
            now = int(self.clock())
            feed = parse(payload, stop, now)
            self.cache[stop] = (min(now+CACHE_SECONDS,feed["expires"]),feed)
            if len(self.cache)>256:
                self.cache.popitem(last=False)
            return feed


monitor = Monitor()


def application(environ,start_response):
    """WSGI application. Bind only behind an authenticated, rate-limited HTTPS gateway."""
    route = re.fullmatch(r"/v1/stop/([0-9]{1,8})",environ.get("PATH_INFO",""))
    if not route or environ.get("REQUEST_METHOD")!="GET" or environ.get("QUERY_STRING"):
        status,body="400 Bad Request",{"state":"invalid"}
    else:
        try:
            body=monitor.get(route.group(1))
            status="200 OK"
        except Unavailable:
            status,body="503 Service Unavailable",{"state":"unavailable"}
    content=json.dumps(body,ensure_ascii=False).encode("utf-8")
    start_response(status,[("Content-Type","application/json; charset=utf-8"),
                           ("Cache-Control","no-store"),("Content-Length",str(len(content)))])
    return [content]
