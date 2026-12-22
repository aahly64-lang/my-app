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
    same(titles(s),Collections.emptyList(),"nothing yet");same(s.nextAt,NOW+300,"first alert");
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
