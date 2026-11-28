package com.personal.dolphinnav;

import android.service.notification.NotificationListenerService;

/**
 * Empty notification listener. Android only lets an app read other apps' media sessions
 * (song title, artist, play/pause) if the user has granted it "Notification access";
 * this service is what that permission is attached to.
 */
public class MediaListener extends NotificationListenerService {
}
