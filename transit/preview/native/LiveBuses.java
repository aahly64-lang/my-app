package il.board.transit;

import com.facebook.react.bridge.*;
import java.util.concurrent.*;

/** Bridge only. The request limits are in LiveFeed and are shared by every screen. */
public final class LiveBuses extends ReactContextBaseJavaModule {
  private static final ExecutorService worker=Executors.newSingleThreadExecutor();
  private static final LiveFeed feed=new LiveFeed();
  LiveBuses(ReactApplicationContext ctx){super(ctx);}
  @Override public String getName(){return "LiveBuses";}
  @ReactMethod public void vehicles(String routes,Promise p){
    worker.execute(()->{
      try{p.resolve(feed.rows(routes,System.currentTimeMillis()));}
      catch(LiveFeed.Failure e){p.reject(e.getMessage(),e.getMessage());}
      catch(OutOfMemoryError e){p.reject("memory","memory");}
    });
  }
}
