package com.lucifer.omniverse;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

public class OfflineDownloadService extends Service {
    public static final String CHANNEL_ID = "omniverse_offline_dl";
    public static final int NOTIF_ID = 4401;
    public static final String ACTION_START = "com.lucifer.omniverse.DL_START";
    public static final String ACTION_UPDATE = "com.lucifer.omniverse.DL_UPDATE";
    public static final String ACTION_STOP = "com.lucifer.omniverse.DL_STOP";
    public static final String EXTRA_TEXT = "text";
    public static final String EXTRA_PERCENT = "percent";

    public static void startOrUpdate(Context ctx, String text, int percent) {
        if (ctx == null) return;
        try {
            Intent intent = new Intent(ctx, OfflineDownloadService.class);
            intent.setAction(ACTION_UPDATE);
            intent.putExtra(EXTRA_TEXT, text != null ? text : "Downloading episode...");
            intent.putExtra(EXTRA_PERCENT, Math.max(0, Math.min(100, percent)));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(intent);
            } else {
                ctx.startService(intent);
            }
        } catch (Exception ignored) {}
    }

    public static void stop(Context ctx) {
        if (ctx == null) return;
        try {
            Intent intent = new Intent(ctx, OfflineDownloadService.class);
            intent.setAction(ACTION_STOP);
            ctx.stopService(intent);
        } catch (Exception ignored) {}
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null && nm.getNotificationChannel(CHANNEL_ID) == null) {
                NotificationChannel ch = new NotificationChannel(
                    CHANNEL_ID,
                    "Offline Episode Downloads",
                    NotificationManager.IMPORTANCE_LOW
                );
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        }
    }

    private Notification buildNotification(String text, int percent) {
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);
        b.setContentTitle("Lucifer Omniverse")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, Math.max(0, Math.min(100, percent)), percent <= 0);
        return b.build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        ensureChannel();
        String text = intent != null ? intent.getStringExtra(EXTRA_TEXT) : "Downloading episode...";
        if (text == null || text.isEmpty()) text = "Downloading episode...";
        int pct = intent != null ? intent.getIntExtra(EXTRA_PERCENT, 0) : 0;
        Notification notif = buildNotification(text, pct);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIF_ID, notif);
            }
        } catch (Exception ignored) {}
        return START_NOT_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        OfflineDownloaderPlugin.cancelAllFromTaskRemoved();
        stopForeground(true);
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }
}
