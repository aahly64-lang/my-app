package il.board.transit;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.os.*;

/** Runs only after the user asks for live reminders, and stops by itself when the trip ends. */
public final class TripService extends Service {
  static final String LIVE="travel-live",ALERTS="travel-alerts",STOP="il.board.transit.STOP";
  static final int ONGOING=7301,FALLBACK=7302;
  static final long LIMIT=5*3600;
  static volatile String following="";
  private HandlerThread thread;
  private Handler handler;
  private PowerManager.WakeLock lock;
  private TripWatch watch;
  private long until;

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
  static void alert(Context c,TripWatch.Alert a){
    c.getSystemService(NotificationManager.class).notify(FALLBACK+a.id,new Notification.Builder(c,ALERTS)
      .setSmallIcon(android.R.drawable.ic_menu_directions).setContentTitle(a.title).setContentText(a.body)
      .setStyle(new Notification.BigTextStyle().bigText(a.body))
      .setCategory(Notification.CATEGORY_REMINDER).setAutoCancel(true).setContentIntent(open(c)).build());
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
    Notification first=ongoing("ליווי נסיעה","בודק זמן אמת…");
    try{
      if(Build.VERSION.SDK_INT>=29)startForeground(ONGOING,first,ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
      else startForeground(ONGOING,first);
    }catch(RuntimeException refused){finish();return START_NOT_STICKY;}
    String plan=intent==null?null:intent.getStringExtra("plan");
    if(plan==null||STOP.equals(intent.getAction())){finish();return START_NOT_STICKY;}
    TripWatch next;
    try{next=new TripWatch(plan);}catch(RuntimeException bad){finish();return START_NOT_STICKY;}
    if(thread==null){
      thread=new HandlerThread("trip");thread.start();handler=new Handler(thread.getLooper());
      lock=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"transit:trip");
      lock.acquire(LIMIT*1000);
    }
    handler.removeCallbacksAndMessages(null);
    following=next.plan.key;
    handler.post(()->{
      watch=next;
      until=Math.min(System.currentTimeMillis()/1000+LIMIT,next.end()+5400);
      tick();
    });
    return START_REDELIVER_INTENT;
  }
  private void tick(){
    long ms=System.currentTimeMillis(),now=ms/1000;
    String rows=null,routes=watch.routes();
    if(!routes.isEmpty())try{rows=LiveBuses.feed.rows(routes,ms);}catch(LiveFeed.Failure|OutOfMemoryError none){}
    TripWatch.Step s;
    try{s=watch.step(rows,now);}catch(RuntimeException bad){finish();return;}
    if(s.done||now>until){finish();return;}
    for(TripWatch.Alert a:s.alerts)alert(this,a);
    fallback(this,s.next,s.nextAt);
    getSystemService(NotificationManager.class).notify(ONGOING,ongoing(s.title,s.body));
    handler.postDelayed(this::tick,20000);
  }
  /** One alarm a minute after the next alert. It speaks only if this service was stopped by the phone. */
  static void fallback(Context c,TripWatch.Alert a,long at){
    AlarmManager m=c.getSystemService(AlarmManager.class);
    Intent i=new Intent(c,TripAlarm.class);
    if(a!=null)i.putExtra("id",a.id).putExtra("title",a.title).putExtra("body",a.body);
    PendingIntent p=PendingIntent.getBroadcast(c,FALLBACK,i,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
    if(a==null)m.cancel(p);else m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,(at+60)*1000,p);
  }
  private void finish(){
    following="";fallback(this,null,0);
    if(handler!=null)handler.removeCallbacksAndMessages(null);
    stopForeground(STOP_FOREGROUND_REMOVE);stopSelf();
  }
  public void onTimeout(int id,int type){finish();}
  @Override public void onDestroy(){
    following="";
    if(thread!=null)thread.quitSafely();
    if(lock!=null&&lock.isHeld())lock.release();
    super.onDestroy();
  }
}
