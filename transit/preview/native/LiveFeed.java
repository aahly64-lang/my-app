package il.board.transit;

import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;
import org.brotli.dec.BrotliInputStream;

/**
 * National vehicle snapshot of the Public Knowledge Workshop (hasadna/open-bus-siri-requester).
 * One small file a minute holds every active bus. It is read here because it is several megabytes
 * of JSON after decompression. No Android dependency, so it can be tested on a desktop.
 */
public final class LiveFeed {
  static final String BASE="https://open-bus-siri-requester.hasadna.org.il/";
  static final long MAX_AGE=240000,MAX_REPORT=420000,FRESH=55000,RETRY=15000;
  static final int MAX_FILE=8<<20,MAX_JSON=48<<20;
  private static final Pattern ID=Pattern.compile("\"last_snapshot_id\"\\s*:\\s*\"(\\d{4}/\\d\\d/\\d\\d/\\d\\d/\\d\\d)\"");
  private static final Pattern TIME=Pattern.compile("(\\d{4})-(\\d\\d)-(\\d\\d)T(\\d\\d):(\\d\\d):(\\d\\d)(?:\\.\\d+)?(?:Z|([+-])(\\d\\d):(\\d\\d))");

  public static final class Snapshot {
    public long taken;
    /** Route ID to "origin,seen,order,lat,lon" rows. Times are Unix seconds. */
    public final Map<String,List<String>> routes=new HashMap<>();
  }
  public static final class Failure extends IOException {
    Failure(String code){super(code);}
  }

  private Snapshot held;
  private String heldId="",reason="offline";
  private long next,blocked;
  private int failures;

  /** Rows for the wanted routes, each prefixed with its route ID. Throws Failure with a short code. */
  public synchronized String rows(String wanted,long now) throws Failure {
    if(next>now+600000){next=0;blocked=0;} // The phone's clock was moved back.
    if(held!=null&&Math.abs(now-held.taken)>MAX_AGE)held=null;
    if(now>=next&&now>=blocked){
      try{refresh(now);failures=0;blocked=0;}
      catch(Failure e){reason=e.getMessage();}
      catch(SocketTimeoutException e){reason="timeout";}
      catch(IOException|RuntimeException e){reason="offline";}
      if(next<=now){
        blocked=now+Math.min(600000L,30000L<<Math.min(5,failures++));
      }
    }
    if(held==null)throw new Failure(reason);
    StringBuilder out=new StringBuilder().append(held.taken/1000);
    for(String route:new LinkedHashSet<>(Arrays.asList(wanted.split(",")))){
      List<String> rows=held.routes.get(route);
      if(rows!=null)for(String row:rows)out.append(';').append(route).append(',').append(row);
    }
    return out.toString();
  }

  private void refresh(long now) throws IOException {
    Matcher m=ID.matcher(new String(get("daemon_status.json",4096),StandardCharsets.UTF_8));
    if(!m.find())throw new Failure("answer");
    String id=m.group(1);
    if(held!=null&&id.equals(heldId)){next=now+RETRY;return;}
    Snapshot s=parse(new ByteArrayInputStream(get(id+".br",MAX_FILE)),now);
    if(Math.abs(now-s.taken)>MAX_AGE)throw new Failure("old");
    held=s;heldId=id;next=now+FRESH;
  }

  private static byte[] get(String path,int limit) throws IOException {
    HttpURLConnection c=(HttpURLConnection)new URL(BASE+path).openConnection();
    try{
      c.setConnectTimeout(6000);c.setReadTimeout(12000);
      c.setInstanceFollowRedirects(false);c.setUseCaches(false);
      c.setRequestProperty("Accept-Encoding","identity");
      c.setRequestProperty("User-Agent","PersonalBoardTransit/0.19 (Android)");
      int code=c.getResponseCode();
      if(code!=200)throw new Failure(String.valueOf(code));
      ByteArrayOutputStream out=new ByteArrayOutputStream();
      try(InputStream in=c.getInputStream()){
        byte[] buf=new byte[32768];int n;
        while((n=in.read(buf))!=-1){
          if(out.size()+n>limit)throw new Failure("answer");
          out.write(buf,0,n);
        }
      }
      return out.toByteArray();
    }finally{c.disconnect();}
  }

  static final class Limited extends FilterInputStream {
    private long left=MAX_JSON;
    Limited(InputStream in){super(in);}
    @Override public int read() throws IOException {int v=super.read();if(v>=0)used(1);return v;}
    @Override public int read(byte[] b,int off,int len) throws IOException {
      int n=super.read(b,off,len);if(n>0)used(n);return n;
    }
    private void used(int n) throws IOException {left-=n;if(left<0)throw new Failure("answer");}
  }

  public static Snapshot parse(InputStream compressed,long now) throws IOException {
    Snapshot s=new Snapshot();
    boolean[] ok={false};
    try(JsonReader r=new JsonReader(new InputStreamReader(new Limited(new BrotliInputStream(compressed)),StandardCharsets.UTF_8))){
      r.beginObject();
      while(r.hasNext()){
        if(!r.nextName().equals("Siri")){r.skipValue();continue;}
        r.beginObject();
        while(r.hasNext()){
          if(!r.nextName().equals("ServiceDelivery")){r.skipValue();continue;}
          r.beginObject();
          while(r.hasNext())switch(r.nextName()){
            case "ResponseTimestamp":s.taken=time(text(r));break;
            case "Status":ok[0]="true".equalsIgnoreCase(text(r));break;
            case "StopMonitoringDelivery":each(r,()->{
              r.beginObject();
              while(r.hasNext()){
                if(r.nextName().equals("MonitoredStopVisit"))each(r,()->visit(r,s,now));
                else r.skipValue();
              }
              r.endObject();
            });break;
            default:r.skipValue();
          }
          r.endObject();
        }
        r.endObject();
      }
      r.endObject();
    }catch(Failure e){throw e;}
    catch(IOException|RuntimeException e){throw new Failure("answer");}
    if(!ok[0]||s.taken==0)throw new Failure("answer");
    return s;
  }
  private interface Item {void read() throws IOException;}
  /** A list with one member is written as a bare object in this feed. */
  private static void each(JsonReader r,Item item) throws IOException {
    if(r.peek()!=JsonToken.BEGIN_ARRAY){
      if(r.peek()==JsonToken.BEGIN_OBJECT)item.read();else r.skipValue();
      return;
    }
    r.beginArray();
    while(r.hasNext()){if(r.peek()==JsonToken.BEGIN_OBJECT)item.read();else r.skipValue();}
    r.endArray();
  }
  private static String text(JsonReader r) throws IOException {
    JsonToken t=r.peek();
    if(t==JsonToken.STRING||t==JsonToken.NUMBER)return r.nextString();
    if(t==JsonToken.BOOLEAN)return String.valueOf(r.nextBoolean());
    r.skipValue();return "";
  }
  private static void visit(JsonReader r,Snapshot s,long now) throws IOException {
    long seen=0,origin=0;String route="",order="",lat="",lon="";
    r.beginObject();
    while(r.hasNext()){
      String field=r.nextName();
      if(field.equals("RecordedAtTime")){seen=time(text(r));continue;}
      if(!field.equals("MonitoredVehicleJourney")||r.peek()!=JsonToken.BEGIN_OBJECT){r.skipValue();continue;}
      r.beginObject();
      while(r.hasNext()){
        String name=r.nextName();boolean object=r.peek()==JsonToken.BEGIN_OBJECT;
        if(name.equals("LineRef"))route=text(r);
        else if(name.equals("OriginAimedDepartureTime"))origin=time(text(r));
        else if(object&&name.equals("VehicleLocation")){
          r.beginObject();
          while(r.hasNext()){
            String part=r.nextName();
            if(part.equals("Latitude"))lat=text(r);else if(part.equals("Longitude"))lon=text(r);else r.skipValue();
          }
          r.endObject();
        }else if(object&&name.equals("MonitoredCall")){
          r.beginObject();
          while(r.hasNext()){if(r.nextName().equals("Order"))order=text(r);else r.skipValue();}
          r.endObject();
        }else r.skipValue();
      }
      r.endObject();
    }
    r.endObject();
    if(!route.matches("\\d{1,9}")||origin==0||seen==0||now-seen>MAX_REPORT||seen-now>120000)return;
    if(!order.matches("\\d{1,4}")||!lat.matches("\\d{2}\\.\\d+")||!lon.matches("\\d{2}\\.\\d+"))return;
    List<String> rows=s.routes.get(route);
    if(rows==null)s.routes.put(route,rows=new ArrayList<>(4));
    rows.add(origin/1000+","+seen/1000+","+order+","+lat+","+lon);
  }
  /** Unix milliseconds, or 0. An hour without an offset is ambiguous and is rejected. */
  static long time(String v){
    Matcher m=TIME.matcher(v);
    if(!m.matches())return 0;
    int y=n(m,1),mo=n(m,2);
    if(mo<3){y--;mo+=12;}
    long days=365L*y+y/4-y/100+y/400+(153*(mo-3)+2)/5+n(m,3)-719469;
    long t=((days*24+n(m,4))*60+n(m,5))*60+n(m,6);
    if(m.group(7)!=null)t-=("-".equals(m.group(7))?-1:1)*(n(m,8)*3600L+n(m,9)*60L);
    return t*1000;
  }
  private static int n(Matcher m,int i){return Integer.parseInt(m.group(i));}
}
