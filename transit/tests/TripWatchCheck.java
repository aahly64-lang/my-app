package il.board.transit;

import java.nio.file.*;
import java.util.*;

/** The same cases as "Estimated arrival" in screen.test.cjs, then a whole trip with a change. */
public final class TripWatchCheck {
  static final long NOW=1_797_900_000L;
  static void same(Object got,Object want,String what){if(!Objects.equals(got,want))throw new AssertionError(what+": "+got+" instead of "+want);}
  static TripWatch.Leg line(String route,long origin,int board,int alight,int walk){
    TripWatch.Leg l=new TripWatch.Leg();
    l.route=l.line=route;l.origin=origin;l.board=board;l.alight=alight;l.walk=walk;l.from="א"+board;l.to="ב"+alight;
    l.calls=new double[10][];
    for(int i=0;i<10;i++)l.calls[i]=new double[]{i+1,i*180,i*180,32+i/100.0,34.8};
    l.depart=origin+(board-1)*180;l.arrive=origin+(alight-1)*180;return l;
  }
  static String bus(String route,long origin,long seen,int order,double lat){return ";"+route+","+origin+","+seen+","+order+","+lat+",34.8";}
  static Long eta(long origin,long seen,int order,double lat,int seq){
    TripWatch.Call c=TripWatch.estimate(line("9",origin,1,10,0),seq,"1"+bus("9",origin,seen,order,lat),NOW);
    return c==null?null:c.gone?-1L:c.eta-NOW;
  }
  static List<String> titles(TripWatch.Step s){List<String> t=new ArrayList<>();for(TripWatch.Alert a:s.alerts)t.add(a.title);return t;}
  static String json(String key,TripWatch.Leg... legs){
    TripWatch.Plan p=new TripWatch.Plan();p.key=key;p.legs=legs;return new com.google.gson.Gson().toJson(p);
  }
  static TripWatch watch(int stops,boolean remind,TripWatch.Leg... legs){
    TripWatch.Plan p=new TripWatch.Plan();p.key="w";p.legs=legs;p.wake=stops;p.remind=remind;
    return new TripWatch(new com.google.gson.Gson().toJson(p));
  }
  /** Drives the whole trip in steps of twenty seconds. `at` says where the phone is, null without a position. */
  static List<String> ride(TripWatch w,long from,java.util.function.LongFunction<Double> at){
    List<String> all=new ArrayList<>();
    for(long t=from;t<from+9000;t+=20){
      Double lat=at.apply(t);
      if(lat!=null)w.located(lat,34.8,20,t);
      TripWatch.Step s=w.step(null,t);
      for(TripWatch.Alert a:s.alerts)all.add((t-from)+(a.loud()?" loud ":" ")+a.title);
      if(s.done)break;
    }
    return all;
  }
  static void wake(long o){
    // Stop 5 to stop 9, one stop every three minutes. Leaves stop 5 at o+720 and arrives at o+1440.
    String loud=" loud 🔔 מתקרבים לירידה · ב9",near=" לקראת ירידה · ב9";
    TripWatch.Leg l=line("9",o,5,9,0);
    same(ride(watch(2,false,l),o,t->null),Arrays.asList("1080"+loud,"1260"+near),"timetable only, two stops before");
    same(ride(watch(1,false,l),o,t->null),Arrays.asList("1260"+loud),"one stop before");
    same(ride(watch(3,false,l),o,t->null),Arrays.asList("900"+loud,"1260"+near),"three stops before");
    same(ride(watch(9,false,l),o,t->null),Arrays.asList("900"+loud,"1260"+near),"not before the ride begins");
    same(ride(watch(2,false,line("9",o,5,6,0)),o,t->null),Arrays.asList("760 loud 🔔 מתקרבים לירידה · ב6"),"a single stop");
    // The bus comes ten minutes late. The phone waits at the stop and then moves with the bus.
    java.util.function.LongFunction<Double> late=t->32+Math.max(4,Math.min(9,(t-o-600)/180.0))/100;
    same(ride(watch(2,false,l),o,late),Arrays.asList("1700"+loud,"1860"+near),"late bus by the phone");
    // The position is lost in the middle: goes on with the delay that was known.
    List<String> lost=ride(watch(2,false,l),o,t->t<o+1500?late.apply(t):null);
    same(lost,Arrays.asList("1680"+loud,"1860"+near),"lost position");
    // Early by six minutes. Without the phone's position it would ring too late.
    same(ride(watch(2,false,l),o,t->t<o+660?null:32+Math.min(9,(t-o+300)/180.0)/100).get(0),"800"+loud,"early bus");
    // Far from the route: another bus was taken, so the timetable decides.
    same(ride(watch(2,false,l),o,t->31.5),Arrays.asList("1080"+loud,"1260"+near),"elsewhere");
    // Walking along the route to the stop is not riding.
    TripWatch w=watch(2,false,l);w.located(32.06,34.8,20,o+300);
    if(!w.step(null,o+300).title.startsWith("קו"))throw new AssertionError("walking");
    // Every part of a trip with a change, and the ordinary reminders with it.
    w=watch(2,true,line("9",o,5,9,300),line("7",o+900,3,6,120));
    same(ride(w,o,t->null),Arrays.asList("0 בעוד 10 דקות יוצאים","420 לצאת עכשיו","1080"+loud,"1260"+near,
      "1500 loud 🔔 מתקרבים לירידה · ב6","1620 לקראת ירידה · ב6"),"with a change");
    same(w.said(),"1,2,10,11,50,51","said");
    // The phone stopped the service and started it again: nothing is said twice.
    w=watch(2,true,line("9",o,5,9,300));w.restore("1,2,50");
    same(ride(w,o+1100,t->null),Arrays.asList("160"+near),"restarted");
    w=watch(2,false,l);TripWatch.Step s=w.step(null,o);
    same(s.ahead.size(),1,"one alarm");same(s.ahead.get(0).at,o+1080,"alarm by the timetable");
    w.located(32.04,34.8,20,o+1300);s=w.step(null,o+1300);
    if(s.ahead.get(0).at<=o+1300)throw new AssertionError("the alarm moves with a late bus");
  }
  public static void main(String[] args) throws Exception {
    same(eta(NOW-720,NOW,5,32.04,8),540L,"on time");
    same(eta(NOW-720,NOW,6,32.04,8),540L,"next stop reported");
    same(eta(NOW-720,NOW,5,32.045,8),450L,"between stops");
    same(eta(NOW-792,NOW,5,32.04,8),594L,"slower");
    same(eta(NOW-1720,NOW,5,32.04,8),702L,"limited pace");
    same(eta(NOW-600,NOW,5,32.04,8),540L,"early");
    same(eta(NOW-720,NOW-60,5,32.04,8),480L,"older report");
    same(eta(NOW-720,NOW,5,32.04,5),0L,"at the stop");
    same(eta(NOW-720,NOW,5,32.04,3),-1L,"passed");
    same(eta(NOW+300,NOW,1,32,8),null,"not on its way");
    same(eta(NOW-720,NOW-500,5,32.04,8),null,"old");
    same(eta(NOW-720,NOW,5,31,8),null,"far");
    same(eta(NOW-9000,NOW,5,32.04,8),null,"another trip");

    // Planned: board stop 5 at NOW+1200, leave 5 minutes before. The bus runs five minutes late.
    long o=NOW+480;
    TripWatch.Leg change=line("7",o+900,3,6,120);change.backup="אם לא מספיקים: קו 18";
    TripWatch w=new TripWatch(json("k",line("9",o,5,8,300),change));
    same(w.routes(),"9,7","routes");
    TripWatch.Step s=w.step(null,NOW);
    same(titles(s),Collections.emptyList(),"nothing yet");same(s.ahead.get(0).at,NOW+300,"first alert");same(s.ahead.size(),4,"every alert has its own alarm");
    if(!s.title.contains("לפי הלוח"))throw new AssertionError(s.title);
    s=w.step("1"+bus("9",o,NOW+780,1,32),NOW+780); // Leaves the first stop five minutes late.
    same(titles(s),Arrays.asList("בעוד 10 דקות יוצאים"),"planned leave passed by, bus is late");
    if(!s.title.contains("זמן אמת")||!s.body.contains("עוד 4 תחנות"))throw new AssertionError(s.title+s.body);
    same(titles(w.step("1"+bus("9",o,NOW+780,1,32),NOW+790)),Collections.emptyList(),"once");
    s=w.step("1"+bus("9",o,NOW+1200,3,32.024),NOW+1290);
    same(titles(s),Arrays.asList("לצאת עכשיו"),"leave with the late bus");
    s=w.step("1"+bus("9",o,NOW+1600,6,32.05),NOW+1600);
    if(!s.title.startsWith("ירידה"))throw new AssertionError(s.title);
    // Arrives about NOW+2000 and walks two minutes. The next bus leaves stop 3 as planned at NOW+1740.
    same(titles(s),Arrays.asList("ההחלפה לקו 7 בסכנה"),"missed change");
    if(!s.alerts.get(0).body.endsWith(change.backup))throw new AssertionError(s.alerts.get(0).body);
    s=w.step("1"+bus("9",o,NOW+1880,7,32.062),NOW+1880);
    same(titles(s),Arrays.asList("לקראת ירידה · ב8"),"get off");
    s=w.step("1"+bus("9",o,NOW+2100,8,32.0701),NOW+2100);
    same(s.done,false,"second leg");
    s=w.step("1"+bus("7",o+900,NOW+2400,6,32.0501),NOW+2400);
    same(s.done,true,"finished");
    // Without any live data the timetable drives the same alerts.
    w=new TripWatch(json("p",line("9",o,5,8,300)));
    List<String> all=new ArrayList<>();long t=NOW;
    for(;t<NOW+4000&&!(s=w.step(null,t)).done;t+=20)all.addAll(titles(s));
    same(all,Arrays.asList("בעוד 10 דקות יוצאים","לצאת עכשיו","לקראת ירידה · ב8"),"timetable only");
    same(t,NOW+1800,"ends a minute after the planned arrival");
    wake(o);
    for(String bad:new String[]{"","{}","{\"legs\":[{}]}"})
      try{new TripWatch(bad);throw new AssertionError("accepted "+bad);}catch(IllegalArgumentException ok){}
    // Optional: lines of "json|seq|rows|now|expected" written by the TypeScript estimator.
    if(args.length>0){
      int n=0;long worst=0;
      for(String row:Files.readAllLines(Paths.get(args[0]))){
        String[] v=row.split("\\|");TripWatch.Call c=TripWatch.estimate(new TripWatch(v[0]).plan.legs[0],Integer.parseInt(v[1]),v[2],Long.parseLong(v[3]));
        String got=c==null?"none":c.gone?"gone":"eta";
        same(got,v[4].matches("\\d+")?"eta":v[4],row);
        if(got.equals("eta"))worst=Math.max(worst,Math.abs(c.eta-Long.parseLong(v[4])));
        n++;
      }
      System.out.println(n+" real cases, largest difference "+worst+" s");
    }
    System.out.println("ok");
  }
}
