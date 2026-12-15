package app.flumpd;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** After an update installs the app is closed by Android, so offer to open it again. */
public class UpdatedReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null || !Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        Intent open = new Intent(ctx, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        try {
            // works when Android allows it, otherwise the notification below is the way back in
            ctx.startActivity(open);
        } catch (Throwable ignored) {
            // blocked in the background
        }
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null || !nm.areNotificationsEnabled()) return;
            String channel = "updated";
            if (Build.VERSION.SDK_INT >= 26) {
                nm.createNotificationChannel(new NotificationChannel(channel, "App updates", NotificationManager.IMPORTANCE_HIGH));
            }
            PendingIntent pi = PendingIntent.getActivity(ctx, 4242, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            android.app.Notification n = new android.app.Notification.Builder(ctx, channel)
                    .setSmallIcon(R.drawable.ic_stat_hero)
                    .setLargeIcon(appIcon(ctx))
                    .setContentTitle("GitFlumped was updated")
                    .setContentText("Tap to open it again")
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .build();
            nm.notify(4242, n);
        } catch (Throwable ignored) {
            // no notification, nothing else to do
        }
    }

    /** The app icon as a picture for the notification. */
    private static android.graphics.Bitmap appIcon(Context ctx) {
        try {
            android.graphics.drawable.Drawable d = ctx.getDrawable(R.drawable.ic_launcher);
            if (d == null) return null;
            int size = 192;
            android.graphics.Bitmap bmp = android.graphics.Bitmap.createBitmap(size, size, android.graphics.Bitmap.Config.ARGB_8888);
            android.graphics.Canvas c = new android.graphics.Canvas(bmp);
            // round the corners like the launcher icon
            android.graphics.Path clip = new android.graphics.Path();
            clip.addRoundRect(new android.graphics.RectF(0, 0, size, size), size * 0.22f, size * 0.22f, android.graphics.Path.Direction.CW);
            c.clipPath(clip);
            d.setBounds(0, 0, size, size);
            d.draw(c);
            return bmp;
        } catch (Throwable e) {
            return null;
        }
    }
}
