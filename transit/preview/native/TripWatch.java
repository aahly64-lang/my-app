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
    String backup=""; // What to take when the change to this leg is missed.
    long origin,depart,arrive;
    int board,alight,walk;
    double[][] calls; // seq, arr, dep, lat, lon
  }
  static final class Plan {String key="";Leg[] legs;}
  static final class Call {
    long eta;boolean gone;int stops;
    Call(long eta,boolean gone,int stops){this.eta=eta;this.gone=gone;this.stops=stops;}
  }
  static final class Alert {
    final int id;final String title,body;
    Alert(int id,String title,String body){this.id=id;this.title=title;this.body=body;}
  }
  static final class Step {
    String title="",body="";
    boolean done;
    final List<Alert> alerts=new ArrayList<>();
    /** The next alert, for a fallback alarm in case this process is stopped. */
    long nextAt;Alert next;
  }

  final Plan plan;
  private int leg;
  private boolean riding;
  private final Set<Integer> sent=new HashSet<>();

  TripWatch(String json){
    plan=new Gson().fromJson(json,Plan.class);
    if(plan==null||plan.legs==null||plan.legs.length==0)throw new IllegalArgumentException("plan");
    for(Leg l:plan.legs)if(l.calls==null||l.calls.length<2)throw new IllegalArgumentException("calls");
  }
  String routes(){
    Set<String> all=new LinkedHashSet<>();
    for(Leg l:plan.legs)if(!l.route.isEmpty())all.add(l.route);
    return String.join(",",all);
  }
  long end(){return plan.legs[plan.legs.length-1].arrive;}

  /** `rows` is the answer of LiveFeed.rows, or null when there is no live data. */
  Step step(String rows,long now){
    Step s=new Step();
    Leg l=plan.legs[leg];
    Call on=estimate(l,l.board,rows,now),off=estimate(l,l.alight,rows,now);
    long board=on!=null&&!on.gone?on.eta:l.depart;
    // Without a live bus the planned times decide when a part of the trip is over.
    if(!riding&&(on!=null?on.gone:now>=l.depart+30))riding=true;
    if(riding&&(off!=null?off.gone||off.stops==0:now>=l.arrive+60)){
      if(leg==plan.legs.length-1){s.done=true;return s;}
      leg++;riding=false;
      return step(rows,now);
    }
    if(!riding){
      long leave=board-l.walk;
      boolean live=on!=null;
      s.title="קו "+l.line+" · "+wait(board,now)+(live?" · זמן אמת":" · לפי הלוח");
      s.body=(leg==0&&leave>now?"לצאת ב־"+clock(leave)+" · ":"")+"עלייה ב־"+clock(board)+" · "+l.from+stops(on);
      if(leg==0){
        Alert soon=new Alert(1,"בעוד 10 דקות יוצאים","קו "+l.line+" יגיע ב־"+clock(board)+" · "+l.from);
        Alert go=new Alert(2,"לצאת עכשיו","קו "+l.line+" יגיע ב־"+clock(board)+" · "+l.from);
        if(now>=leave){fire(s,go);sent.add(1);}
        else if(now>=leave-600&&leave-now>120)fire(s,soon);
        plan(s,leave-600,soon,now);plan(s,leave,go,now);
      }
    }else{
      long arrive=off!=null?off.eta:l.arrive;
      s.title="ירידה "+wait(arrive,now)+(off!=null?" · זמן אמת":" · לפי הלוח");
      s.body=l.to+" · "+clock(arrive)+stops(off);
      boolean last=leg==plan.legs.length-1;
      Alert down=new Alert(10+leg,"לקראת ירידה · "+l.to,
        "קו "+l.line+" · "+clock(arrive)+(last?"":" · המשך לקו "+plan.legs[leg+1].line)+" · בדקו את התחנה בפועל");
      long at=Math.max(l.depart,arrive-180);
      if(now>=at||(off!=null&&off.stops==1))fire(s,down);
      plan(s,at,down,now);
      if(!last){
        Leg n=plan.legs[leg+1];
        Call next=estimate(n,n.board,rows,now);
        long leaves=next!=null&&!next.gone?next.eta:n.depart;
        long slack=leaves-arrive-n.walk;
        // Only a live time says something that the planned trip did not.
        if((off!=null||next!=null)&&slack<60)
          fire(s,new Alert(30+leg,"ההחלפה לקו "+n.line+" בסכנה","הגעה "+clock(arrive)+", קו "+n.line+" יוצא "+clock(leaves)+" · "+n.from+
            (n.backup.isEmpty()?"":" · "+n.backup)));
      }
    }
    return s;
  }
  private void fire(Step s,Alert a){if(sent.add(a.id))s.alerts.add(a);}
  private void plan(Step s,long at,Alert a,long now){
    if(at>now&&!sent.contains(a.id)&&(s.next==null||at<s.nextAt)){s.nextAt=at;s.next=a;}
  }
  private static String stops(Call c){
    return c==null||c.gone||c.stops==0?"":c.stops==1?" · בתחנה שלפניך":" · עוד "+c.stops+" תחנות";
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
