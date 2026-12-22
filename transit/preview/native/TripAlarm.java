package il.board.transit;

import android.content.*;

public final class TripAlarm extends BroadcastReceiver {
  @Override public void onReceive(Context c,Intent i){
    // The running service has already alerted, or knows that the bus is late.
    if(!TripService.following.isEmpty())return;
    String title=i.getStringExtra("title");
    if(title!=null){
      int id=i.getIntExtra("id",0);
      TripService.channels(c);
      TripService.alert(c,new TripWatch.Alert(id,title,i.getStringExtra("body")));
      SharedPreferences memory=TripService.saved(c);
      String said=memory.getString("said","");
      memory.edit().putString("said",said.isEmpty()?""+id:said+","+id).commit();
    }
    // An exact alarm may start a service, so the trip is followed again.
    if(TripService.saved(c).contains("plan"))TripService.resume(c);
  }
}
