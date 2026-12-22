package il.board.transit;

import java.io.*;
import java.nio.file.*;
import java.util.*;

/** Usage: LiveFeedCheck sample.br [snapshot.br takenAt]. The second file only prints a summary. */
public final class LiveFeedCheck {
  static void check(boolean ok,String what){if(!ok)throw new AssertionError(what);}
  public static void main(String[] args) throws Exception {
    for(String v:new String[]{"2026-12-22T07:11:22+02:00","2027-02-28T23:59:59+02:00","2028-02-29T00:00:00+03:00","2026-03-01T01:02:03.456Z","2026-01-01T00:00:00-05:30"})
      check(LiveFeed.time(v)==java.time.OffsetDateTime.parse(v).toEpochSecond()*1000,v);
    for(String v:new String[]{"","2026-12-22T07:11:22","2026-12-22"})check(LiveFeed.time(v)==0,v);
    try{LiveFeed.parse(new ByteArrayInputStream(new byte[]{1,2,3}),0);check(false,"damaged file");}
    catch(LiveFeed.Failure e){check(e.getMessage().equals("answer"),e.getMessage());}
    LiveFeed.Snapshot sample=LiveFeed.parse(new ByteArrayInputStream(Files.readAllBytes(Paths.get(args[0]))),1797916350000L);
    check(sample.taken==1797916350000L,"taken");
    check(sample.routes.keySet().equals(new HashSet<>(Arrays.asList("9","6"))),"unusable rows are dropped, a single visit is read");
    check(sample.routes.get("9").equals(Arrays.asList("1797915600,1797916320,4,32.1,34.8")),sample.routes.get("9").toString());
    if(args.length==1){System.out.println("ok");return;}
    byte[] raw=Files.readAllBytes(Paths.get(args[1]));
    long now=Long.parseLong(args[2])*1000,t=System.nanoTime();
    LiveFeed.Snapshot s=LiveFeed.parse(new ByteArrayInputStream(raw),now);
    int rows=0;for(List<String> v:s.routes.values())rows+=v.size();
    System.out.println(rows+" vehicles, "+s.routes.size()+" routes, taken "+s.taken/1000+", "+(System.nanoTime()-t)/1000000+" ms");
    System.out.println(s.routes.entrySet().iterator().next());
  }
}
