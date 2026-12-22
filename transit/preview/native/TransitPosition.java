package il.board.transit;

import android.content.Context;
import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import com.facebook.react.bridge.*;

/** One foreground-only Android fix, independent of Google Play Services. */
public final class TransitPosition extends ReactContextBaseJavaModule implements LifecycleEventListener {
  private final Handler main = new Handler(Looper.getMainLooper());
  private final LocationManager manager;
  private Request current;
  private boolean paused;
  TransitPosition(ReactApplicationContext context) {
    super(context);
    manager = (LocationManager)context.getSystemService(Context.LOCATION_SERVICE);
    context.addLifecycleEventListener(this);
  }
  @Override public String getName(){return "TransitPosition";}
  // checkSelfPermission is a read-only check for the preview's own UID and package.
  private String level(){
    Context ctx=getReactApplicationContext();
    if(ctx.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED)return "fine";
    if(ctx.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED)return "coarse";
    return "none";
  }
  @ReactMethod public void permissionLevel(Promise result){
    try{result.resolve(level());}catch(RuntimeException e){result.resolve("unknown");}
  }
  @ReactMethod public void servicesEnabled(Promise result){
    try{
      if(manager==null){result.resolve(null);return;}
      if(Build.VERSION.SDK_INT>=28)result.resolve(manager.isLocationEnabled());
      else result.resolve(manager.isProviderEnabled(LocationManager.GPS_PROVIDER)||
                          manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER));
    }catch(RuntimeException e){result.resolve(null);}
  }
  @ReactMethod public void locate(String token, Promise result) {
    main.post(() -> {
      if (current != null) current.finish(null);
      if (paused || manager == null) { result.resolve(null); return; }
      try{if("none".equals(level())){result.resolve(null);return;}}
      catch(RuntimeException e){result.resolve(null);return;}
      current = new Request(token, result);
      current.start();
    });
  }
  @ReactMethod public void cancel(String token) {
    main.post(() -> { if (current != null && current.token.equals(token)) current.finish(null); });
  }
  @Override public void onHostResume(){ paused=false; }
  @Override public void onHostPause(){ paused=true; if(current!=null)current.finish(null); }
  @Override public void onHostDestroy(){ onHostPause(); }
  @Override public void invalidate(){
    getReactApplicationContext().removeLifecycleEventListener(this);
    main.post(this::onHostPause);
    super.invalidate();
  }

  private final class Request implements LocationListener {
    final String token;
    final Promise promise;
    Location best;
    final Runnable expiry = () -> finish(best);
    Request(String id,Promise p){token=id;promise=p;}
    @android.annotation.SuppressLint("MissingPermission")
    void start(){
      main.postDelayed(expiry, 10500);
      boolean listening=false;
      for(String provider:new String[]{LocationManager.NETWORK_PROVIDER,LocationManager.GPS_PROVIDER}){
        if(current!=this) return;
        try {
          if(!manager.isProviderEnabled(provider))continue;
          onLocationChanged(manager.getLastKnownLocation(provider));
          if(current!=this)return;
          manager.requestLocationUpdates(provider,1000L,0f,this,Looper.getMainLooper());
          listening=true;
        }catch(SecurityException | IllegalArgumentException ignored){ /* permission or provider unavailable */ }
        catch(RuntimeException unavailable){ /* try the other provider */ }
      }
      if(!listening)finish(best);
    }
    @Override public void onLocationChanged(Location value){
      if(current!=this||value==null||!value.hasAccuracy()||value.getAccuracy()<=0)return;
      long age=(SystemClock.elapsedRealtimeNanos()-value.getElapsedRealtimeNanos())/1000000L;
      if(age<0||age>600000L)return;
      if(age<=30000L && value.getAccuracy()<=150){finish(value);return;}
      if(best==null||value.getAccuracy()<best.getAccuracy())best=value;
    }
    void finish(Location fix){
      if(current!=this)return;
      current=null;
      main.removeCallbacks(expiry);
      try{manager.removeUpdates(this);}catch(RuntimeException ignored){}
      if(fix==null){promise.resolve(null);return;}
      WritableMap coords=Arguments.createMap(), payload=Arguments.createMap();
      coords.putDouble("latitude",fix.getLatitude());
      coords.putDouble("longitude",fix.getLongitude());
      coords.putDouble("accuracy",fix.getAccuracy());
      payload.putMap("coords",coords);
      payload.putDouble("timestamp",fix.getTime());
      promise.resolve(payload);
    }
    @Override public void onProviderDisabled(String provider){}
    @Override public void onProviderEnabled(String provider){}
    @Override public void onStatusChanged(String provider,int status,Bundle extras){}
  }
}
