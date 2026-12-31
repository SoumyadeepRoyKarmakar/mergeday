package io.github.soumyadeeproykarmakar.mergeday;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Deadline reminders that arrive while the app is closed, and after a restart. */
public class Reminders extends BroadcastReceiver {
    private static final String CHANNEL = "deadlines";
    private static final String LIST = "list";

    @Override
    public void onReceive(Context context, Intent intent) {
        // Alarms are lost on a restart, so what is still ahead is set again.
        if (intent.getAction() != null) {
            set(context, saved(context));
            return;
        }
        show(context, intent.getStringExtra("title"), intent.getStringExtra("body"), intent.getStringExtra("tag"));
    }

    private static SharedPreferences store(Context context) {
        return context.getSharedPreferences("reminders", Context.MODE_PRIVATE);
    }

    private static String saved(Context context) {
        return store(context).getString(LIST, "[]");
    }

    static synchronized void plan(Context context, String list) {
        String before = saved(context);
        if (before.equals(list)) return;
        try {
            AlarmManager alarms = context.getSystemService(AlarmManager.class);
            for (int i = 0; i < new JSONArray(before).length(); i++) alarms.cancel(alarm(context, i, null));
        } catch (JSONException broken) {
            // Nothing readable was planned.
        }
        store(context).edit().putString(LIST, list).commit();
        set(context, list);
    }

    private static void set(Context context, String list) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        try {
            JSONArray items = new JSONArray(list);
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.getJSONObject(i);
                if (item.getLong("at") > System.currentTimeMillis()) {
                    PendingIntent alarm = alarm(context, i, item);
                    if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) {
                        alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, item.getLong("at"), alarm);
                    } else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, item.getLong("at"), alarm);
                }
            }
        } catch (JSONException broken) {
            store(context).edit().remove(LIST).apply();
        }
    }

    private static PendingIntent alarm(Context context, int number, JSONObject item) {
        Intent intent = new Intent(context, Reminders.class);
        if (item != null) {
            intent.putExtra("title", item.optString("title")).putExtra("body", item.optString("body")).putExtra("tag", item.optString("tag"));
        }
        return PendingIntent.getBroadcast(context, number, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static boolean allowed(Context context) {
        return context.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    static void show(Context context, String title, String body, String tag) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Deadlines", NotificationManager.IMPORTANCE_HIGH));
        PendingIntent open = PendingIntent.getActivity(context, 0, new Intent(context, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        manager.notify(tag, 1, new Notification.Builder(context, CHANNEL).setSmallIcon(R.drawable.notice).setColor(0xffd9601f)
            .setContentTitle(title).setContentText(body).setContentIntent(open).setAutoCancel(true).build());
    }
}
