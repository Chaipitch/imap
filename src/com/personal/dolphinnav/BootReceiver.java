package com.personal.dolphinnav;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Starts the trip logger when the head unit boots (i.e. when the car is switched on). */
public class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context c, Intent i) {
        TripService.start(c);
    }
}
