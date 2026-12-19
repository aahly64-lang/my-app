package il.board.transit;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.text.*;
import java.util.*;
import java.util.regex.*;
import java.util.zip.*;

/** Streaming Israel GTFS compiler. Has no Android dependency so it can also be tested on desktop. */
public final class Timetable {
  public interface Sink {
    void insert(String table, Object... columns) throws IOException;
    void progress(int rows) throws IOException;
  }
  private static final long DAY = 86400000L;
  private static final String[] WEEK = {"sunday","monday","tuesday","wednesday","thursday","friday","saturday"};
  private final SimpleDateFormat input = dateFormat("yyyyMMdd"), iso = dateFormat("yyyy-MM-dd");
  private final Map<String,Long> masks = new HashMap<>();
  private final Map<String,String> agencies = new HashMap<>();
  private final Set<String> stops = new HashSet<>(), routes = new HashSet<>();
  private final Map<String,Trip> trips = new HashMap<>();
  private final Set<String> usedShapes = new HashSet<>();
  private final Map<String,Integer> patterns = new HashMap<>();
  private final Sink sink;
  private long first = Long.MAX_VALUE, last = Long.MIN_VALUE;
  private int longest, accepted, bad;
  private static final Pattern CITY = Pattern.compile("עיר:\\s*(.*?)(?:\\s*רציף:|\\s*קומה:|$)");
  private static final Pattern PLATFORM = Pattern.compile("רציף:\\s*(\\d+)\\s+קומה:");
  private static final Pattern IGNORE = Pattern.compile("['\"׳״‘’“”\\u0591-\\u05bd\\u05bf\\u05c1\\u05c2]");
  private static final Pattern BREAK = Pattern.compile("[^a-z0-9א-ת]+");
  public Timetable(Sink sink) { this.sink=sink; }
  private static SimpleDateFormat dateFormat(String fmt) {
    SimpleDateFormat f = new SimpleDateFormat(fmt,Locale.US);
    f.setTimeZone(TimeZone.getTimeZone("UTC")); f.setLenient(false); return f;
  }
  private long day(String d) throws IOException {
    try { check(d.length()==8); return input.parse(d).getTime(); }
    catch(ParseException ex){ throw new IOException("Bad service date"); }
  }
  private static void check(boolean valid) throws IOException {
    if (!valid) throw new IOException("Invalid or unsupported timetable");
  }
  private static String normal(String s){
    return BREAK.matcher(IGNORE.matcher(s.toLowerCase(Locale.ROOT)).replaceAll("")).replaceAll(" ").trim();
  }
  private static final class Trip {
    final String route, head, shape; final long days;
    Trip(String r,String h,long d,String s){route=r;head=h;days=d;shape=s;}
  }
  // CSV names may include escaped punctuation. Fail closed on unsupported or broken rows.
  static String[] split(String line) throws IOException {
    check(line.length()<65536);
    if(line.indexOf('"')<0)return line.split(",",-1);
    List<String> parts=new ArrayList<>(); StringBuilder word=new StringBuilder();boolean quoted=false;
    for(int i=0;i<line.length();i++){
      char c=line.charAt(i);
      if(c=='"' && (quoted || word.length()==0)){
        if(quoted && i+1<line.length() && line.charAt(i+1)=='"'){word.append('"');i++;}
        else quoted=!quoted;
      } else if(c==','&&!quoted){parts.add(word.toString());word.setLength(0);}
      else word.append(c);
    }
    check(!quoted); parts.add(word.toString()); return parts.toArray(new String[0]);
  }
  private static final class Rows implements AutoCloseable {
    final BufferedReader in;
    final Map<String,Integer> columns=new HashMap<>();
    final int width;
    String[] cells;
    Rows(ZipFile zip,String name)throws IOException{
      ZipEntry e=zip.getEntry(name+".txt");check(e!=null && e.getSize()>0);
      in=new BufferedReader(new InputStreamReader(zip.getInputStream(e),StandardCharsets.UTF_8),65536);
      String header=in.readLine();check(header!=null);
      String[] names=split(header.replace("\ufeff",""));width=names.length;
      for(int i=0;i<width;i++)check(columns.put(names[i],i)==null);
    }
    int index(String k)throws IOException {Integer i=columns.get(k);check(i!=null);return i;}
    boolean next()throws IOException{
      String row;
      do {row=in.readLine(); if(row==null)return false;}while(row.isEmpty());
      cells=split(row);check(cells.length==width);return true;
    }
    String get(String k)throws IOException{return cells[index(k)];}
    String optional(String k){Integer i=columns.get(k);return i==null?"":cells[i];}
    public void close()throws IOException{in.close();}
  }
  private void calendar(ZipFile z)throws IOException{
    try(Rows r=new Rows(z,"calendar")){
      while(r.next()){
        long a=day(r.get("start_date")),b=day(r.get("end_date"));
        check(b>=a); first=Math.min(first,a);last=Math.max(last,b);
      }
    }
    boolean exceptions=z.getEntry("calendar_dates.txt")!=null;
    if(exceptions)try(Rows r=new Rows(z,"calendar_dates")){
      while(r.next()){long v=day(r.get("date"));first=Math.min(v,first);last=Math.max(v,last);}
    }
    check(first<=last&&(last-first)/DAY<62);
    try(Rows r=new Rows(z,"calendar")){
      while(r.next()){
        long bits=0;
        long a=day(r.get("start_date")),b=day(r.get("end_date"));
        for(long d=a;d<=b;d+=DAY){
          String flag=r.get(WEEK[(int)((d/DAY+4)%7)]);
          if("1".equals(flag))bits|=1L<<((d-first)/DAY);
          else check("0".equals(flag));
        }
        check(masks.put(r.get("service_id"),bits)==null);
      }
    }
    if(exceptions)try(Rows r=new Rows(z,"calendar_dates")){
      while(r.next()){
        String k=r.get("service_id"),kind=r.get("exception_type");
        long flag=1L<<((day(r.get("date"))-first)/DAY);
        long mask=masks.containsKey(k)?masks.get(k):0;
        check(kind.equals("1")||kind.equals("2"));
        masks.put(k,kind.equals("1")?mask|flag:mask&~flag);
      }
    }
  }
  private void readTables(ZipFile z)throws IOException{
    try(Rows r=new Rows(z,"agency")){
      while(r.next()){
        check("Asia/Jerusalem".equals(r.get("agency_timezone")));
        agencies.put(r.get("agency_id"),r.get("agency_name"));
      }
    }
    try(Rows r=new Rows(z,"stops")){
      while(r.next()){
        String id=r.get("stop_id"),name=r.get("stop_name"),code=r.optional("stop_code"),desc=r.optional("stop_desc");
        Matcher match=CITY.matcher(desc),platform=PLATFORM.matcher(desc);
        String city=match.find()?match.group(1).trim():"";
        String search=normal(name+" "+city+" "+code+" "+desc.replaceAll("^רחוב:","").split("עיר:",2)[0]);
        if(platform.find()&&Integer.parseInt(platform.group(1))>0)name+=" · רציף "+platform.group(1);
        double lat=Double.parseDouble(r.get("stop_lat")),lon=Double.parseDouble(r.get("stop_lon"));
        check(Math.abs(lat)<90&&Math.abs(lon)<180&&stops.add(id));
        sink.insert("stops",id,code,name,city,lat,lon,search);
      }
    }
    try(Rows r=new Rows(z,"routes")){
      while(r.next()){
        String id=r.get("route_id"),line=r.get("route_short_name"),name=r.get("route_long_name"),agency=agencies.get(r.get("agency_id"));
        check(agency!=null&&routes.add(id));
        sink.insert("routes",id,line,name,agency,Integer.parseInt(r.get("route_type")),normal(line+" "+name+" "+agency));
      }
    }
    // Share repeated strings so the in-memory trip index fits modest heaps.
    Map<String,String> pool=new HashMap<>();
    try(Rows r=new Rows(z,"trips")){
      while(r.next()){
        String id=r.get("trip_id"),route=r.get("route_id"),head=r.optional("trip_headsign").replace("_"," · ");
        check(routes.contains(route)&&trips.size()<800000);
        Long days=masks.get(r.get("service_id"));check(days!=null);
        if(!pool.containsKey(head))pool.put(head,head);
        if(!pool.containsKey(route))pool.put(route,route);
        String shape=r.optional("shape_id");
        if(!pool.containsKey(shape))pool.put(shape,shape);
        check(trips.put(id,new Trip(pool.get(route),pool.get(head),days,pool.get(shape)))==null);
      }
    }
  }
  static int clock(String x)throws IOException{
    int len=x.length();check((len==7||len==8)&&x.charAt(len-6)==':'&&x.charAt(len-3)==':');
    int h=0,m=0,s=0;
    for(int i=0;i<len;i++){
      if(i==len-6||i==len-3)continue;
      int v=x.charAt(i)-'0';check(v>=0&&v<10);
      if(i<len-6)h=h*10+v;else if(i<len-3)m=m*10+v;else s=s*10+v;
    }
    check(h<48&&m<60&&s<60);return h*3600+m*60+s;
  }
  private static int flag(String s){return s.isEmpty()?0:Integer.parseInt(s);}
  private static final class Visit {
    final String stop; final int seq,arr,dep,board,alight;
    Visit(Rows r,int[] index)throws IOException{
      String[] a=r.cells;
      stop=a[index[1]];seq=Integer.parseInt(a[index[2]]);arr=clock(a[index[3]]);dep=clock(a[index[4]]);
      board=index[5]<0?0:flag(a[index[5]]); alight=index[6]<0?0:flag(a[index[6]]);
    }
  }
  private void store(String id,List<Visit> events)throws IOException{
    Trip t=trips.remove(id);check(t!=null);
    if(t.days==0)return;
    if(events.size()<2){bad++;return;}
    Collections.sort(events,(a,b)->Integer.compare(a.seq,b.seq));
    int start=events.get(0).arr,prev=-1,end=-1;
    StringBuilder key=new StringBuilder(t.route).append('|').append(t.head.length()).append(':').append(t.head);
    for(Visit e:events){
      if(!stops.contains(e.stop)||e.seq<=prev||e.arr<end||e.dep<e.arr){bad++;return;}
      prev=e.seq;end=e.dep;
      key.append('|').append(e.seq).append(',').append(e.stop.length()).append(':').append(e.stop).append(',')
          .append(e.arr-start).append(',').append(e.dep-start).append(',').append(e.board).append(',').append(e.alight);
    }
    String signature=key.toString();
    Integer pattern=patterns.get(signature);
    if(pattern==null){
      pattern=patterns.size()+1;patterns.put(signature,pattern);
      sink.insert("patterns",pattern,t.route,t.head);
      for(Visit e:events)sink.insert("visits",pattern,e.seq,e.stop,e.arr-start,e.dep-start,e.board,e.alight);
    }
    sink.insert("runs",pattern,start,t.days,id);
    if(!t.shape.isEmpty()){usedShapes.add(t.shape);sink.insert("ride_shapes",id,t.shape);}
    accepted++;longest=Math.max(longest,end);
  }
  private static final class Pt {
    final int seq;final double lat,lon;
    Pt(int s,double a,double b){seq=s;lat=a;lon=b;}
  }
  private static void delta(StringBuilder out,int d) {
    int v=d<0?~(d<<1):d<<1;
    while(v>=32){out.append((char)(63+32+(v&31)));v>>=5;}
    out.append((char)(63+v));
  }
  private void shape(String id,List<Pt> points)throws IOException{
    if(id==null||points.size()<2)return;
    points.sort(Comparator.comparingInt(p->p.seq));
    for(int i=1;i<points.size();i++)if(points.get(i-1).seq>=points.get(i).seq)return;
    BitSet keep=new BitSet();keep.set(0);keep.set(points.size()-1);
    ArrayDeque<int[]> jobs=new ArrayDeque<>();jobs.add(new int[]{0,points.size()-1});
    while(!jobs.isEmpty()){
      int[] pair=jobs.pop();int a=pair[0],b=pair[1];
      Pt first=points.get(a),last=points.get(b);
      double dx=(last.lat-first.lat)*111195,dy=(last.lon-first.lon)*94000,den=dx*dx+dy*dy,best=25;
      int at=-1;
      for(int i=a+1;i<b;i++){
        Pt p=points.get(i);double px=(p.lat-first.lat)*111195,py=(p.lon-first.lon)*94000;
        double t=den>0?Math.max(0,Math.min(1,(px*dx+py*dy)/den)):0;
        double dist=(px-t*dx)*(px-t*dx)+(py-t*dy)*(py-t*dy);
        if(dist>best){best=dist;at=i;}
      }
      if(at>=0){keep.set(at);jobs.push(new int[]{a,at});jobs.push(new int[]{at,b});}
    }
    StringBuilder out=new StringBuilder();int lat=0,lon=0;
    for(int i=keep.nextSetBit(0);i>=0;i=keep.nextSetBit(i+1)){
      Pt p=points.get(i);int x=(int)Math.round(p.lat*100000),y=(int)Math.round(p.lon*100000);
      delta(out,x-lat);delta(out,y-lon);lat=x;lon=y;
    }
    sink.insert("shape_geometry",id,out.toString());
  }
  private void geometry(ZipFile z)throws IOException {
    if(z.getEntry("shapes.txt")==null||usedShapes.isEmpty())return;
    try(Rows r=new Rows(z,"shapes")){
      int key=r.index("shape_id"),seq=r.index("shape_pt_sequence"),lat=r.index("shape_pt_lat"),lon=r.index("shape_pt_lon");
      String id=null;List<Pt> points=new ArrayList<>();Set<String> seen=new HashSet<>();int count=0;
      while(r.next()){
        String next=r.cells[key];
        if(!next.equals(id)){
          if(id!=null&&usedShapes.contains(id)&&seen.add(id))shape(id,points);
          points.clear();id=next;
        }
        if(usedShapes.contains(id)){
          double x=Double.parseDouble(r.cells[lat]),y=Double.parseDouble(r.cells[lon]);
          check(Math.abs(x)<90&&Math.abs(y)<180&&points.size()<30000);
          points.add(new Pt(Integer.parseInt(r.cells[seq]),x,y));
        }
        if(++count%100000==0)sink.progress(count);
      }
      if(id!=null&&usedShapes.contains(id)&&seen.add(id))shape(id,points);
    }
  }
  public void compile(File file,String digest)throws IOException{
    try(ZipFile z=new ZipFile(file)){
      check(z.getEntry("frequencies.txt")==null&&z.size()<150);
      long size=0;Enumeration<? extends ZipEntry> files=z.entries();
      while(files.hasMoreElements()){
        long bytes=files.nextElement().getSize();check(bytes>=0&&bytes<=(2L<<30));
        size+=bytes;check(size<=(2L<<30));
      }
      calendar(z);readTables(z);
      sink.progress(0);
      try(Rows r=new Rows(z,"stop_times")){
        int[] i={r.index("trip_id"),r.index("stop_id"),r.index("stop_sequence"),r.index("arrival_time"),r.index("departure_time"),
          r.columns.containsKey("pickup_type")?r.index("pickup_type"):-1,r.columns.containsKey("drop_off_type")?r.index("drop_off_type"):-1};
        List<Visit> rows=new ArrayList<>();String id=null;int count=0;
        while(r.next()){
          String tid=r.cells[i[0]];
          if(!tid.equals(id)){
            if(id!=null)store(id,rows);
            rows.clear();id=tid;
          }
          rows.add(new Visit(r,i));check(rows.size()<2000);
          if(++count%100000==0)sink.progress(count);
        }
        if(id!=null)store(id,rows);
      }
      check(accepted>0 && (bad+trips.size())*50<=accepted);
      sink.insert("meta",iso.format(new Date(first)),iso.format(new Date(last)),digest,longest);
      geometry(z);
    }
  }
}
