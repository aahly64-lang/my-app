package il.board.transit;

import android.content.Intent;
import android.os.Build;
import com.facebook.react.bridge.*;
import java.util.concurrent.*;

/** Bridge only. The request limits are in LiveFeed and are shared by every screen. */
public final class LiveBuses extends ReactContextBaseJavaModule {
  private static final ExecutorService worker=Executors.newSingleThreadExecutor();
  static final LiveFeed feed=new LiveFeed();
  LiveBuses(ReactApplicationContext ctx){super(ctx);}
  @Override public String getName(){return "LiveBuses";}
  /** Follows a trip in a foreground service, so that reminders keep up with the bus. */
  @ReactMethod public void watch(String plan,Promise p){
    if(Build.VERSION.SDK_INT<26){p.reject("watch","watch");return;}
    try{
      new TripWatch(plan);
      Intent i=new Intent(getReactApplicationContext(),TripService.class).putExtra("plan",plan);
      getReactApplicationContext().startForegroundService(i);
      p.resolve(null);
    }catch(RuntimeException e){p.reject("watch","watch");}
  }
  /** The alarm before getting off, for a trip that is still far away. `start` is in Unix seconds. */
  @ReactMethod public void prepare(String plan,double start,Promise p){
    if(Build.VERSION.SDK_INT<26){p.reject("watch","watch");return;}
    try{
      new TripWatch(plan);
      if(!TripService.following.isEmpty())getReactApplicationContext().stopService(new Intent(getReactApplicationContext(),TripService.class));
      TripService.following="";
      TripService.prepare(getReactApplicationContext(),plan,(long)start);
      p.resolve(null);
    }catch(RuntimeException e){p.reject("watch","watch");}
  }
  @ReactMethod public void watching(Promise p){p.resolve(TripService.following);}
  /**
   * "reminders,stops,key" of the trip that is followed now or will be: 1 when its ordinary reminders are on,
   * and how many stops before getting off its alarm rings (0 without one). Empty without a trip.
   */
  @ReactMethod public void state(Promise p){
    try{
      String plan=TripService.saved(getReactApplicationContext()).getString("plan",null);
      TripWatch w=plan==null?null:new TripWatch(plan);
      p.resolve(w==null||w.end()+5400<System.currentTimeMillis()/1000?"":(w.plan.remind?"1,":"0,")+w.plan.wake+","+w.plan.key);
    }catch(RuntimeException old){p.resolve("");}
  }
  @ReactMethod public void unwatch(Promise p){
    getReactApplicationContext().stopService(new Intent(getReactApplicationContext(),TripService.class));
    TripService.following="";
    TripService.clear(getReactApplicationContext());
    p.resolve(null);
  }
  @ReactMethod public void vehicles(String routes,Promise p){
    worker.execute(()->{
      try{p.resolve(feed.rows(routes,System.currentTimeMillis()));}
      catch(LiveFeed.Failure e){p.reject(e.getMessage(),e.getMessage());}
      catch(OutOfMemoryError e){p.reject("memory","memory");}
    });
  }
}
