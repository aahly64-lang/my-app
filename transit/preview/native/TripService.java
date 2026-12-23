package il.board.transit;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.location.*;
import android.os.*;
import java.util.*;

/**
 * Runs only after the user asks for live reminders or for the alarm before getting off, and stops by itself
 * when the trip ends. Everything that is still to be said also has its own system alarm, so that it is said
 * even if the phone stops this service.
 */
public final class TripService extends Service {
  static final String LIVE="travel-live",ALERTS="travel-alerts",STOP="il.board.transit.STOP",TAKE="il.board.transit.TAKE";
  static final int ONGOING=7301,FALLBACK=7302,ALARMS=7400,START=7399,IDS=50;
  static final long LIMIT=5*3600;
  static volatile String following="";
  private HandlerThread thread;
  private Handler handler;
  private PowerManager.WakeLock lock;
  private TripWatch watch;
  private long until;
  private final Map<Integer,Long> alarms=new HashMap<>();
  private int looking; // Seconds between positions. 0 when not looking.
  private final LocationListener listener=new LocationListener(){
    @Override public void onLocationChanged(Location l){
      if(watch!=null)watch.located(l.getLatitude(),l.getLongitude(),l.hasAccuracy()?l.getAccuracy():999,l.getTime()/1000);
    }
    @Override public void onProviderEnabled(String p){}
    @Override public void onProviderDisabled(String p){}
    @Override public void onStatusChanged(String p,int s,Bundle b){}
  };

  @Override public IBinder onBind(Intent i){return null;}
  static void channels(Context c){
    NotificationManager m=c.getSystemService(NotificationManager.class);
    NotificationChannel live=new NotificationChannel(LIVE,"נסיעה פעילה",NotificationManager.IMPORTANCE_LOW);
    live.setShowBadge(false);m.createNotificationChannel(live);
    NotificationChannel alerts=new NotificationChannel(ALERTS,"תזכורות נסיעה לפי זמן אמת",NotificationManager.IMPORTANCE_HIGH);
    alerts.setShowBadge(false);m.createNotificationChannel(alerts);
  }
  static PendingIntent open(Context c){
    Intent i=c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
    return i==null?null:PendingIntent.getActivity(c,0,i,PendingIntent.FLAG_IMMUTABLE);
  }
  static SharedPreferences saved(Context c){return c.getSharedPreferences("transit_trip",Context.MODE_PRIVATE);}
  /** The app's own alarm clock rings it, with its sound, vibration and full screen. */
  static void ring(Context c,int id,String title,String body,long at){
    c.sendBroadcast(new Intent().setClassName(c,"expo.modules.geoalarm.TransitRingReceiver")
      .putExtra("id",id).putExtra("title",title).putExtra("body",body).putExtra("at",at*1000));
  }
  static void alert(Context c,TripWatch.Alert a){
    if(a.loud()){ring(c,a.id,a.title,a.body,0);return;}
    Notification.Builder b=new Notification.Builder(c,ALERTS)
      .setSmallIcon(android.R.drawable.ic_menu_directions).setContentTitle(a.title).setContentText(a.body)
      .setStyle(new Notification.BigTextStyle().bigText(a.body))
      .setCategory(Notification.CATEGORY_REMINDER).setAutoCancel(true).setContentIntent(open(c));
    if(a.way>=0){
      Intent take=new Intent(c,TripService.class).setAction(TAKE).putExtra("alert",a.id).putExtra("leg",a.leg).putExtra("way",a.way);
      b.addAction(new Notification.Action.Builder(null,"עובר למסלול הזה",
        PendingIntent.getForegroundService(c,100+a.id,take,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT)).build());
    }
    c.getSystemService(NotificationManager.class).notify(FALLBACK+a.id,b.build());
  }
  private Notification ongoing(String title,String body){
    PendingIntent stop=PendingIntent.getService(this,1,new Intent(this,TripService.class).setAction(STOP),PendingIntent.FLAG_IMMUTABLE);
    return new Notification.Builder(this,LIVE).setSmallIcon(android.R.drawable.ic_menu_directions)
      .setContentTitle(title).setContentText(body).setStyle(new Notification.BigTextStyle().bigText(body))
      .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false).setVisibility(Notification.VISIBILITY_PUBLIC)
      .setCategory(Notification.CATEGORY_NAVIGATION).setContentIntent(open(this))
      .addAction(new Notification.Action.Builder(null,"הפסקה",stop).build()).build();
  }
  @Override public int onStartCommand(Intent intent,int flags,int id){
    channels(this);
    boolean stop=intent!=null&&STOP.equals(intent.getAction());
    // From the button of an alert: the same trip goes on with other vehicles.
    boolean take=intent!=null&&TAKE.equals(intent.getAction());
    boolean again=take||intent==null||intent.getBooleanExtra("resume",false)||(flags&START_FLAG_REDELIVERY)!=0;
    SharedPreferences memory=saved(this);
    String before=memory.getString("plan",null),said=memory.getString("said","");
    String plan=again&&before!=null||intent==null?before:intent.getStringExtra("plan");
    TripWatch next=null;
    if(plan!=null&&!stop)try{
      next=new TripWatch(plan);
      if(again)next.restore(said);
      if(take){
        next.take(intent.getIntExtra("leg",0),intent.getIntExtra("way",-1));
        getSystemService(NotificationManager.class).cancel(FALLBACK+intent.getIntExtra("alert",0));
      }
      // Only the settings of the same trip changed: what was said stays said, the alarm is set anew.
      else if(next.plan.key.equals(following))for(String s:said.split(","))
        if(!s.isEmpty()&&Integer.parseInt(s)<10)next.restore(s);
    }catch(RuntimeException bad){next=null;}
    if(!foreground(ongoing("ליווי נסיעה","בודק זמן אמת…"),next!=null&&next.plan.wake>0)){finish(false);return START_NOT_STICKY;}
    if(next==null){finish(true);return START_NOT_STICKY;}
    if(thread==null){
      thread=new HandlerThread("trip");thread.start();handler=new Handler(thread.getLooper());
      lock=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"transit:trip");
      lock.acquire(LIMIT*1000);
    }
    handler.removeCallbacksAndMessages(null);
    TripWatch now=next;
    following=now.plan.key;
    // After a step of the previous trip that may still be running.
    handler.post(()->{
      if(!again)clear(this);
      saved(this).edit().putString("plan",now.json()).putString("said",now.said()).apply();
      watch=now;alarms.clear();look(0);
      until=Math.min(System.currentTimeMillis()/1000+LIMIT,now.end()+5400);
      tick();
    });
    return START_REDELIVER_INTENT;
  }
  private boolean foreground(Notification n,boolean position){
    int data=ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
    if(Build.VERSION.SDK_INT>=29&&position&&located())try{
      startForeground(ONGOING,n,data|ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);return true;
    }catch(RuntimeException refused){} // Without the position: by the bus and the timetable.
    try{
      if(Build.VERSION.SDK_INT>=29)startForeground(ONGOING,n,data);else startForeground(ONGOING,n);
      return true;
    }catch(RuntimeException refused){return false;}
  }
  private boolean located(){
    return checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION)==android.content.pm.PackageManager.PERMISSION_GRANTED;
  }
  /** Asks for a position every few seconds, only while it matters. 0 stops. */
  @SuppressWarnings("MissingPermission") private void look(int seconds){
    if(seconds==looking)return;
    looking=seconds;
    LocationManager m=getSystemService(LocationManager.class);
    try{
      m.removeUpdates(listener);
      if(seconds==0||!located())return;
      List<String> known=m.getAllProviders();
      for(String p:new String[]{"fused",LocationManager.GPS_PROVIDER,LocationManager.NETWORK_PROVIDER})
        if(known.contains(p))m.requestLocationUpdates(p,seconds*1000L,0f,listener,thread.getLooper());
    }catch(RuntimeException refused){}
  }
  private void tick(){
    long ms=System.currentTimeMillis(),now=ms/1000;
    String rows=null,routes=watch.routes();
    if(!routes.isEmpty())try{rows=LiveBuses.feed.rows(routes,ms);}catch(LiveFeed.Failure|OutOfMemoryError none){}
    if(following.isEmpty())return; // Stopped while reading.
    TripWatch.Step s;
    try{s=watch.step(rows,now);}catch(RuntimeException bad){finish(false);return;}
    for(TripWatch.Alert a:s.alerts)alert(this,a);
    saved(this).edit().putString("said",watch.said()).apply();
    if(s.done||now>until){finish(true);return;}
    remember(s.ahead);
    look(!watch.wantsPosition(now)?0:watch.farAway(now)?30:10);
    getSystemService(NotificationManager.class).notify(ONGOING,ongoing(s.title,s.body));
    handler.postDelayed(this::tick,20000);
  }
  /**
   * A system alarm for each thing that is still to be said, a little after its time. By then this service
   * has said it and removed the alarm, so it speaks only if the phone stopped the service.
   */
  private void remember(List<TripWatch.Ahead> ahead){
    Set<Integer> gone=new HashSet<>(alarms.keySet());
    for(TripWatch.Ahead a:ahead){
      int id=a.alert.id;gone.remove(id);
      Long at=alarms.get(id);
      if(at!=null&&Math.abs(at-a.at)<30)continue;
      alarms.put(id,a.at);
      if(a.alert.loud())ring(this,id,a.alert.title,a.alert.body,a.at+45);else alarm(this,a.alert,a.at+60);
    }
    for(int id:gone){alarms.remove(id);if(id<IDS)unset(this,id);}
  }
  private static PendingIntent pending(Context c,int id,Intent i,int flags){
    return PendingIntent.getBroadcast(c,ALARMS+id,i,PendingIntent.FLAG_IMMUTABLE|flags);
  }
  private static void set(Context c,int id,Intent i,long at){
    AlarmManager m=c.getSystemService(AlarmManager.class);
    PendingIntent p=pending(c,id,i,PendingIntent.FLAG_UPDATE_CURRENT);
    try{m.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at*1000,p);}
    catch(SecurityException inexact){m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,at*1000,p);}
  }
  private static void alarm(Context c,TripWatch.Alert a,long at){
    set(c,a.id,new Intent(c,TripAlarm.class).putExtra("id",a.id).putExtra("title",a.title).putExtra("body",a.body),at);
  }
  private static void unset(Context c,int id){
    PendingIntent p=pending(c,id,new Intent(c,TripAlarm.class),PendingIntent.FLAG_NO_CREATE);
    if(p!=null){c.getSystemService(AlarmManager.class).cancel(p);p.cancel();}
  }
  /** Nothing of the previous trip will speak any more. */
  static void clear(Context c){
    for(int id=START-ALARMS;id<IDS;id++)unset(c,id);
    ring(c,-1,null,null,0);
    saved(c).edit().clear().apply();
  }
  /** A trip later on: its alarms by the timetable are set now, and the service starts by itself before it. */
  static void prepare(Context c,String plan,long start){
    TripWatch w=new TripWatch(plan);
    clear(c);
    saved(c).edit().putString("plan",plan).putString("said","").apply();
    for(TripWatch.Ahead a:w.step(null,System.currentTimeMillis()/1000).ahead)
      if(a.alert.loud())ring(c,a.alert.id,a.alert.title,a.alert.body,a.at+45);
    set(c,START-ALARMS,new Intent(c,TripAlarm.class),start);
  }
  static void resume(Context c){
    try{c.startForegroundService(new Intent(c,TripService.class).putExtra("resume",true));}
    catch(RuntimeException refused){} // The alarms that were set go on without it.
  }
  /** `over` when the trip ended or the user stopped it. Otherwise the alarms stay and speak on their own. */
  private void finish(boolean over){
    following="";
    if(over)clear(this);
    if(handler!=null){handler.removeCallbacksAndMessages(null);look(0);}
    stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
  }
  public void onTimeout(int id,int type){finish(false);}
  @Override public void onDestroy(){
    following="";
    if(looking>0)look(0);
    if(thread!=null)thread.quitSafely();
    if(lock!=null&&lock.isHeld())lock.release();
    super.onDestroy();
  }
}
