package il.board.transit;

import android.content.*;

public final class TripAlarm extends BroadcastReceiver {
  @Override public void onReceive(Context c,Intent i){
    // The running service has already alerted, or knows that the bus is late.
    if(!TripService.following.isEmpty()||i.getStringExtra("title")==null)return;
    TripService.channels(c);
    TripService.alert(c,new TripWatch.Alert(i.getIntExtra("id",0),i.getStringExtra("title"),i.getStringExtra("body")));
  }
}
