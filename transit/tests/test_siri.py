import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'live'))
import siri

# Deliberately synthetic provider records, never injected into the preview.
NOW = siri.timestamp("2026-12-20T08:00:00+02:00")
DATA = b"""<Siri xmlns="http://www.siri.org.uk/siri"><ServiceDelivery><StopMonitoringDelivery>
<ResponseTimestamp>2026-12-20T08:00:00+02:00</ResponseTimestamp><Status>true</Status>
<MonitoredStopVisit><RecordedAtTime>2026-12-20T07:59:55+02:00</RecordedAtTime><MonitoringRef>123</MonitoringRef>
<MonitoredVehicleJourney><LineRef>17</LineRef><PublishedLineName>42</PublishedLineName>
<FramedVehicleJourneyRef><DataFrameRef>2026-12-20</DataFrameRef><DatedVehicleJourneyRef>111</DatedVehicleJourneyRef></FramedVehicleJourneyRef>
<VehicleRef>PRIVATE</VehicleRef><MonitoredCall><StopPointRef>123</StopPointRef>
<ExpectedArrivalTime>2026-12-20T08:07:00+02:00</ExpectedArrivalTime></MonitoredCall>
</MonitoredVehicleJourney></MonitoredStopVisit></StopMonitoringDelivery></ServiceDelivery></Siri>"""


class TestMonitor(unittest.TestCase):
    def test_matching(self):
        feed=siri.parse(DATA,'123',NOW)
        keys=dict(stop='123',journey='111',service='2026-12-20',line='42',route='17',now=NOW)
        self.assertEqual(siri.prediction(feed,**keys),NOW+420)
        for field in ['journey','stop','line','route','service']:
            self.assertIsNone(siri.prediction(feed,**{**keys,field:'different'}))
        self.assertNotIn('PRIVATE',json.dumps(feed))
        self.assertIsNone(siri.prediction(feed,**{**keys,'now':NOW+117}))

    def test_invalid_and_empty(self):
        for data in [b'',b'<x/>',DATA.replace(b'true',b'false'),b'<!DOCTYPE a>'+DATA,DATA[:-5]]:
            with self.assertRaises(siri.Unavailable):
                siri.parse(data,'123',NOW)
        with self.assertRaises(siri.Unavailable):
            siri.parse(DATA,'123',NOW+130)
        self.assertFalse(siri.parse(DATA,'777',NOW)['visits'])
        self.assertFalse(siri.parse(DATA.replace(b'07:59:55',b'07:40:00'),'123',NOW)['visits'])
        self.assertFalse(siri.parse(DATA.replace(b'08:07:00+02:00',b'08:07:00'),'123',NOW)['visits'])

    def test_budget(self):
        now=[NOW]
        hits=[]
        monitor=siri.Monitor(lambda stop:hits.append(stop) or DATA,lambda:now[0])
        for _ in range(5):
            monitor.get('123')
        self.assertEqual(hits,['123'])
        with self.assertRaises(siri.Unavailable):monitor.get('456')
        with self.assertRaises(ValueError):monitor.get('123&Key=test')
        now[0]+=16
        monitor.get('123')
        self.assertEqual(len(hits),2)

    def test_no_key_no_live(self):
        with patch.dict('os.environ',{},clear=True):
            status=[]
            result=siri.application({"PATH_INFO":"/v1/stop/123","REQUEST_METHOD":"GET"},lambda s,h:status.append(s))
            self.assertTrue(status[0].startswith('503'))
            self.assertEqual(json.loads(result[0]),{"state":"unavailable"})

    def test_gap(self):
        self.assertIsNone(siri.transfer_margin(None,NOW,100,300))
        self.assertTrue(siri.transfer_margin(NOW+60,NOW+420,120,300)['belowMinimum'])
        self.assertFalse(siri.transfer_margin(NOW,NOW+420,120,300)['belowMinimum'])


if __name__=="__main__":unittest.main()
