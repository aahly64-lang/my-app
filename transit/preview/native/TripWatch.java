package il.board.transit;

import com.google.gson.Gson;
import java.text.SimpleDateFormat;
import java.util.*;

/**
 * Follows one chosen trip while the app is closed: decides what the ongoing notification says and when
 * to alert. The arrival estimate is the one of src/Live.ts. No Android dependency.
 */
final class TripWatch {
  static final class Leg {
    String route="",line="",from="",to="";
    Way[] ways; // How to go on when the change to this leg is missed, the earliest first.
    long origin,depart,arrive;
    int board,alight,walk;
    double[][] calls; // seq, arr, dep, lat, lon
  }
  /** Another way on from the stop of a missed change. */
  static final class Way {
    long leave; // The latest time to be at the stop.
    String text="";
    Leg[] legs;
  }
  static final class Plan {
    String key="";Leg[] legs;
    boolean remind=true; // Ordinary reminders: when to leave, a change at risk, before getting off.
    int wake; // A loud alarm this many stops before getting off. 0 turns it off.
  }
  static final class Call {
    long eta;boolean gone;int stops;
    Call(long eta,boolean gone,int stops){this.eta=eta;this.gone=gone;this.stops=stops;}
  }
  static final class Alert {
    final int id;final String title,body;
    final int leg,way; // The way on that this alert offers to take. Without one, -1.
    Alert(int id,String title,String body){this(id,title,body,-1,-1);}
    Alert(int id,String title,String body,int leg,int way){this.id=id;this.title=title;this.body=body;this.leg=leg;this.way=way;}
    /** Rings like an alarm clock until it is stopped. */
    boolean loud(){return id>=WAKE;}
  }
  static final int MISSED=40,WAKE=50;
  static final class Ahead {
    final long at;final Alert alert;
    Ahead(long at,Alert alert){this.at=at;this.alert=alert;}
  }
  static final class Step {
    String title="",body="";
    boolean done;
    final List<Alert> alerts=new ArrayList<>();
    /** Every alert that is still to come, for alarms that speak in case this process is stopped. */
    final List<Ahead> ahead=new ArrayList<>();
  }

  final Plan plan;
  private int leg;
  private boolean riding;
  private final Set<Integer> sent=new TreeSet<>();
  private long delay; // The last known one of this leg, for when the position is lost.
  // The phone's own position.
  private double lat,lon;
  private long fixed; // When it was taken. 0 when unknown.
  private int passed=-1;private long passedAt; // The last stop passed on this leg.

  TripWatch(String json){
    plan=new Gson().fromJson(json,Plan.class);
    if(plan==null||plan.legs==null||plan.legs.length==0)throw new IllegalArgumentException("plan");
    for(Leg l:plan.legs)if(!whole(l))throw new IllegalArgumentException("calls");
  }
  private static boolean whole(Leg l){return l!=null&&l.calls!=null&&l.calls.length>=2;}
  /** The user goes on with another way instead of the legs from `leg` on. False when there is no such way. */
  boolean take(int leg,int way){
    if(leg<1||leg>=plan.legs.length)return false;
    Way[] ways=plan.legs[leg].ways;
    if(ways==null||way<0||way>=ways.length)return false;
    Leg[] on=ways[way].legs;
    if(on==null||on.length==0)return false;
    for(Leg l:on)if(!whole(l))return false;
    Leg[] all=Arrays.copyOf(plan.legs,leg+on.length);
    System.arraycopy(on,0,all,leg,on.length);
    plan.legs=all;
    sent.remove(30+leg-1);sent.remove(MISSED+leg-1); // It has a change of its own.
    return true;
  }
  String json(){return new Gson().toJson(plan);}
  String routes(){
    Set<String> all=new LinkedHashSet<>();
    for(Leg l:plan.legs)if(!l.route.isEmpty())all.add(l.route);
    return String.join(",",all);
  }
  long end(){return plan.legs[plan.legs.length-1].arrive;}
  /** What was already said, so that a restarted service does not say it again. */
  String said(){
    StringBuilder b=new StringBuilder();
    for(int id:sent)b.append(b.length()==0?"":",").append(id);
    return b.toString();
  }
  void restore(String said){
    for(String id:said.split(","))if(!id.isEmpty())sent.add(Integer.parseInt(id));
  }
  /** The phone's position in seconds. Imprecise ones are of no use between two stops. */
  void located(double lat,double lon,double accuracy,long at){
    if(accuracy>200||at<fixed)return;
    this.lat=lat;this.lon=lon;fixed=at;
  }
  /** Is it time to spend battery on the phone's position? From two minutes before boarding. */
  boolean wantsPosition(long now){return plan.wake>0&&(riding||now>=plan.legs[leg].depart-120);}
  /** The alarm is still far, so a position every half a minute is enough. */
  boolean farAway(long now){Leg l=plan.legs[leg];return now<wakeAt(l,l.arrive+delay)-600;}

  private static int index(Leg l,int seq){for(int i=0;i<l.calls.length;i++)if((int)l.calls[i][0]==seq)return i;return -1;}
  /** How many stops before getting off to ring. 0 when the ride has a single stop: then by the time. */
  private int early(Leg l){
    int ride=index(l,l.alight)-index(l,l.board);
    return ride<=1?0:Math.min(plan.wake,ride-1);
  }
  private long wakeAt(Leg l,long arrive){
    int n=early(l),t=index(l,l.alight);
    return n==0?Math.max(l.depart,arrive-180):Math.max(l.depart,arrive-(long)(l.calls[t][1]-l.calls[t-n][2]));
  }
  private Alert wakeUp(int j){
    Leg l=plan.legs[j];boolean last=j==plan.legs.length-1;
    int n=early(l);
    return new Alert(WAKE+j,"🔔 מתקרבים לירידה · "+l.to,
      (n==0?"התחנה הבאה":n==1?"יורדים בתחנה הבאה":"יורדים בעוד "+n+" תחנות")+" · קו "+l.line+(last?"":" · המשך לקו "+plan.legs[j+1].line+" מ"+plan.legs[j+1].from));
  }
  private Alert down(int j,long arrive){
    Leg l=plan.legs[j];boolean last=j==plan.legs.length-1;
    return new Alert(10+j,"לקראת ירידה · "+l.to,
      "קו "+l.line+" · "+clock(arrive)+(last?"":" · המשך לקו "+plan.legs[j+1].line)+" · בדקו את התחנה בפועל");
  }
  private static final Call WAITING=new Call(0,false,-1);
  /**
   * Where the phone is on this leg: stops left to get off, or WAITING at the boarding stop. Null when
   * the position is old or does not fit the route, and then the bus and the timetable decide.
   */
  private Call onBoard(Leg l,long now){
    if(plan.wake<=0||fixed==0||now-fixed>90||fixed-now>30)return null;
    if(!riding&&now<l.depart-90)return null; // Still on the way to the stop, maybe along the route.
    double[][] c=l.calls;int b=index(l,l.board),t=index(l,l.alight);
    if(b<0||t<=b)return null;
    if(passed<b){passed=b;passedAt=Math.min(now,l.depart);}
    // A route may come back near the same street, so it cannot jump ahead faster than a vehicle could.
    int reach=passed+2+(int)(Math.max(0,now-passedAt)/40);
    int at=-1;double detour=Double.MAX_VALUE,past=0,part=0;
    for(int i=passed;i<=Math.min(t-1,reach);i++){
      double a=meters(c[i][3],c[i][4],lat,lon),z=meters(lat,lon,c[i+1][3],c[i+1][4]);
      double length=meters(c[i][3],c[i][4],c[i+1][3],c[i+1][4]),extra=a+z-length;
      if(extra>=detour||extra>Math.max(500,length/2))continue;
      detour=extra;at=i;past=a;part=a+z==0?0:a/(a+z);
    }
    double left=meters(lat,lon,c[t][3],c[t][4]);
    if(at<0)return null;
    if(!riding&&at==b&&past<250)return WAITING;
    if(at>passed){passed=at;passedAt=now;}
    double planned=c[at][2]+part*(c[at+1][1]-c[at][2]);
    long eta=Math.max(now,fixed+Math.max(0,Math.round(c[t][1]-planned)));
    return new Call(eta,false,at==t-1&&left<100?0:t-at);
  }

  /** `rows` is the answer of LiveFeed.rows, or null when there is no live data. */
  Step step(String rows,long now){return step(rows,now,new Step());}
  private Step step(String rows,long now,Step s){
    Leg l=plan.legs[leg];
    boolean last=leg==plan.legs.length-1;
    Call on=estimate(l,l.board,rows,now),off=estimate(l,l.alight,rows,now);
    Call me=onBoard(l,now);
    boolean waiting=me==WAITING,gps=me!=null&&!waiting;
    // The phone knows better than the bus, which may even be another one.
    if(gps)off=me;
    long board=on!=null&&!on.gone?on.eta:l.depart;
    // Without a position the planned times decide when a part of the trip is over.
    if(!riding&&!waiting&&(gps||(on!=null?on.gone:now>=l.depart+30)))riding=true;
    if(riding&&(off!=null?off.gone||off.stops==0:now>=l.arrive+delay+60)){
      // Reached between two looks. Better late than sleeping through the stop.
      if(plan.wake>0&&off!=null)fire(s,wakeUp(leg));
      if(last){s.done=true;return s;}
      leg++;riding=false;delay=0;passed=-1;
      return step(rows,now,s);
    }
    long arrive=l.arrive;
    if(!riding){
      long leave=board-l.walk;
      boolean live=on!=null;
      s.title="קו "+l.line+" · "+wait(board,now)+(live?" · זמן אמת":" · לפי הלוח");
      s.body=(leg==0&&leave>now?"לצאת ב־"+clock(leave)+" · ":"")+"עלייה ב־"+clock(board)+" · "+l.from+stops(on);
      if(on!=null&&!on.gone)arrive=l.arrive+Math.max(0,on.eta-l.depart);
      else if(waiting)arrive=Math.max(l.arrive,l.arrive+now-l.depart);
      // Worth knowing before getting on: with this delay the next vehicle will have left.
      if(!last&&arrive-l.arrive>=120)change(s,rows,now,arrive,true,true);
      if(leg==0&&plan.remind){
        Alert soon=new Alert(1,"בעוד 10 דקות יוצאים","קו "+l.line+" יגיע ב־"+clock(board)+" · "+l.from);
        Alert go=new Alert(2,"לצאת עכשיו","קו "+l.line+" יגיע ב־"+clock(board)+" · "+l.from);
        if(now>=leave){fire(s,go);sent.add(1);}
        else if(now>=leave-600&&leave-now>120)fire(s,soon);
        plan(s,leave-600,soon,now);plan(s,leave,go,now);
      }
    }else{
      if(off!=null)delay=off.eta-l.arrive;
      arrive=l.arrive+delay;
      s.title="ירידה "+wait(arrive,now)+(gps?" · לפי המיקום שלך":off!=null?" · זמן אמת":" · לפי הלוח");
      s.body=l.to+" · "+clock(arrive)+stops(off);
      int early=early(l);
      boolean woken=sent.contains(WAKE+leg);
      if(plan.wake>0&&(off!=null&&early>0?off.stops<=early||now>=arrive-90:now>=wakeAt(l,arrive)))fire(s,wakeUp(leg));
      // After an alarm that came a few stops early, a short reminder at the stop itself.
      if((plan.wake>0?early>1&&woken:plan.remind)&&(now>=Math.max(l.depart,arrive-180)||(off!=null&&off.stops==1)))
        fire(s,down(leg,arrive));
      if(!last)change(s,rows,now,arrive,off!=null,false);
    }
    for(int j=leg;j<plan.legs.length;j++){
      long end=j==leg?arrive:plan.legs[j].arrive;
      if(plan.wake>0)plan(s,wakeAt(plan.legs[j],end),wakeUp(j),now);
      else if(plan.remind)plan(s,Math.max(plan.legs[j].depart,end-180),down(j,end),now);
    }
    return s;
  }
  /**
   * Will the next vehicle still be there? Tells once that it is close and once that it is missed, each
   * with the first way on that can be caught. `live`: the arrival is more than the timetable.
   */
  private void change(Step s,String rows,long now,long arrive,boolean live,boolean before){
    Leg n=plan.legs[leg+1];
    Call next=estimate(n,n.board,rows,now);
    // Only a live time says something that the planned trip did not.
    if(!live&&next==null)return;
    long leaves=next==null?n.depart:next.gone?Math.min(n.depart,now):next.eta;
    long slack=leaves-arrive-n.walk;
    if(slack>=60||before&&slack>=0)return;
    int way=-1;
    if(n.ways!=null)for(int i=0;i<n.ways.length&&way<0;i++)if(n.ways[i].leave>=arrive&&n.ways[i].leave>=now)way=i;
    String on=way>=0?"במקום זה: "+n.ways[way].text:"פתחו את האפליקציה לחיפוש מסלול אחר";
    String times="הגעה "+clock(arrive)+", קו "+n.line+" יוצא "+clock(leaves)+" · "+n.from;
    if(slack>=0){
      if(!sent.contains(MISSED+leg))fire(s,new Alert(30+leg,"ההחלפה לקו "+n.line+" בסכנה",times+(way>=0?" · אם לא מספיקים: "+n.ways[way].text:""),leg+1,way));
      return;
    }
    fire(s,new Alert(MISSED+leg,"כנראה לא תספיק להחלפה לקו "+n.line,on+" · "+times,leg+1,way));
    sent.add(30+leg);
  }
  private void fire(Step s,Alert a){if(sent.add(a.id))s.alerts.add(a);}
  private void plan(Step s,long at,Alert a,long now){
    if(sent.contains(a.id))return;
    // An alarm that is late with its bus moves along, so that it does not ring before its time.
    if(at<=now){if(!a.loud())return;at=now+20;}
    s.ahead.add(new Ahead(at,a));
  }
  private static String stops(Call c){
    return c==null||c.gone||c.stops<=0?"":c.stops==1?" · בתחנה שלפניך":" · עוד "+c.stops+" תחנות";
  }
  static String wait(long at,long now){
    long n=Math.floorDiv(at,60L)-Math.floorDiv(now,60L);
    return n<=0?"עכשיו":n==1?"בעוד דקה":"בעוד "+n+" דק׳";
  }
  static String clock(long at){
    SimpleDateFormat f=new SimpleDateFormat("HH:mm",Locale.US);
    f.setTimeZone(TimeZone.getTimeZone("Asia/Jerusalem"));return f.format(new Date(at*1000));
  }

  /** The same rules as estimate() in src/Live.ts. Null keeps the planned time. */
  static Call estimate(Leg l,int seq,String rows,long now){
    if(rows==null||l.route.isEmpty())return null;
    String[] best=null;long gap=121,seen=0;
    String[] all=rows.split(";");
    for(int i=1;i<all.length;i++){
      String[] v=all[i].split(",");
      if(v.length!=6||!v[0].equals(l.route))continue;
      long g=Math.abs(Long.parseLong(v[1])-l.origin),t=Long.parseLong(v[2]);
      if(g<gap||(g==gap&&g<=120&&t>seen)){best=v;gap=g;seen=t;}
    }
    if(best==null||now-seen>420||seen-now>120)return null;
    int order=Integer.parseInt(best[3]);
    double lat=Double.parseDouble(best[4]),lon=Double.parseDouble(best[5]);
    double[][] c=l.calls;int target=-1,at=-1;
    for(int i=0;i<c.length;i++){
      if((int)c[i][0]==seq)target=i;
      if(at<0&&c[i][0]>=order)at=i;
    }
    if(target<0||(order<=c[0][0]&&seen<l.origin))return null;
    if(at<0)at=c.length-1;
    int index=-1;double detour=Double.MAX_VALUE,past=0,planned=0;
    for(int i=Math.max(0,at-2);i<=Math.min(c.length-2,at+1);i++){
      double a=meters(c[i][3],c[i][4],lat,lon),b=meters(lat,lon,c[i+1][3],c[i+1][4]);
      double length=meters(c[i][3],c[i][4],c[i+1][3],c[i+1][4]),extra=a+b-length;
      if(extra>=detour||extra>Math.max(1000,length))continue;
      detour=extra;index=i;past=a;
      planned=c[i][2]+(a+b==0?0:a/(a+b))*(c[i+1][1]-c[i][2]);
    }
    if(index<0)return null;
    int stops=Math.max(0,target-index);
    if(index>=target)return new Call(now,!(index==target&&past<80),stops);
    double delay=seen-l.origin-planned;
    if(delay< -1200||delay>5400)return null;
    double pace=delay>0&&planned>=300?Math.min(1.3,1+delay/planned):1;
    long eta=Math.round(seen+(c[target][1]-planned)*pace);
    return eta<now-90?null:new Call(Math.max(eta,now),false,stops);
  }
  static double meters(double aLat,double aLon,double bLat,double bLon){
    double r=Math.PI/180,x=Math.sin((bLat-aLat)*r/2),y=Math.sin((bLon-aLon)*r/2);
    return Math.round(12742000*Math.asin(Math.sqrt(Math.min(1,x*x+Math.cos(aLat*r)*Math.cos(bLat*r)*y*y))));
  }
}
