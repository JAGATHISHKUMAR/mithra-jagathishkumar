package app.mithra.field;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * MITHRA's work day: while someone is on duty, takes the phone's position (GPS, or the network when there is no
 * GPS fix) and sends it to the MITHRA server, also with the screen off and the app in the background.
 *
 * - It runs only between Start day and End day, as a foreground service: a notification shows the whole time.
 * - Positions wait in a file on the phone until the server accepts them, so nothing is lost without signal.
 * - When the server says the day has ended (HTTP 409), the service stops by itself.
 * - It keeps nothing after the day: the waiting file is removed when the service stops for good.
 * - For organisations that use Mappls InTouch, it also starts and stops {@link Intouch} with the day.
 */
public class TrackerService extends Service {

    static final String PREFS = "mithra.tracker";
    static final String QUEUE_FILE = "mithra-track-queue.json";
    private static final String CHANNEL = "mithra_on_duty";
    private static final int NOTIFICATION_ID = 4107;
    private static final int MAX_QUEUE = 5000;

    static volatile boolean running = false;
    static volatile long lastFixAt = 0;

    private LocationManager locations;
    private HandlerThread worker;
    private Handler handler;
    private Location last;
    private int loops = 0;
    private final Object lock = new Object();

    private final LocationListener listener = new LocationListener() {
        @Override
        public void onLocationChanged(@NonNull Location l) {
            onFix(l);
        }

        @Override
        public void onProviderEnabled(@NonNull String provider) {}

        @Override
        public void onProviderDisabled(@NonNull String provider) {}
    };

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences p = prefs(this);
        if (p.getString("dayId", null) == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        startInForeground();
        if (!running) begin();
        // Restarted by Android after it stopped the app: carry on with the same day.
        return START_STICKY;
    }

    private void startInForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "On duty", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Shown while MITHRA records your location during your work day.");
            nm.createNotificationChannel(ch);
        }
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("MITHRA · On duty")
            .setContentText("Recording your location until you end your day.")
            .setContentIntent(tap)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build();
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
        ServiceCompat.startForeground(this, NOTIFICATION_ID, n, type);
    }

    private void begin() {
        running = true;
        worker = new HandlerThread("mithra-tracker");
        worker.start();
        handler = new Handler(worker.getLooper());
        locations = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        long interval = Math.max(10_000L, prefs(this).getLong("intervalMs", 30_000L));
        boolean fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        try {
            if (fine && locations.isProviderEnabled(LocationManager.GPS_PROVIDER))
                locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, interval, 15f, listener, worker.getLooper());
            if ((fine || coarse) && locations.isProviderEnabled(LocationManager.NETWORK_PROVIDER))
                locations.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, interval, 15f, listener, worker.getLooper());
        } catch (SecurityException | IllegalArgumentException e) {
            // No permission or no provider: the app shows that location is not allowed.
        }
        handler.post(this::syncIntouch);
        handler.postDelayed(this::sendLoop, interval);
    }

    private void onFix(Location l) {
        // GPS wins over the network: a network fix right after a GPS one is skipped unless it is clearly better.
        if (last != null && l.getTime() - last.getTime() < 10_000 && l.getAccuracy() >= last.getAccuracy()) return;
        last = l;
        lastFixAt = l.getTime();
        try {
            JSONObject fix = new JSONObject();
            fix.put("t", l.getTime());
            fix.put("lat", l.getLatitude());
            fix.put("lng", l.getLongitude());
            if (l.hasAccuracy()) fix.put("accuracy", Math.round(l.getAccuracy()));
            if (l.hasSpeed()) fix.put("speed", l.getSpeed());
            synchronized (lock) {
                JSONArray q = readQueue(this);
                q.put(fix);
                while (q.length() > MAX_QUEUE) q.remove(0);
                writeQueue(this, q);
            }
        } catch (Exception e) {
            // A fix that cannot be stored is skipped; the next one follows within the interval.
        }
    }

    private void sendLoop() {
        if (!running) return;
        send();
        // Every few minutes: try InTouch again if it could not start, and stop it if the organisation left it.
        if (++loops % 10 == 0) syncIntouch();
        long interval = Math.max(10_000L, prefs(this).getLong("intervalMs", 30_000L));
        if (handler != null) handler.postDelayed(this::sendLoop, interval);
    }

    /** Send what is waiting. With no server address (an app built without one), the app sends it instead. */
    private void send() {
        SharedPreferences p = prefs(this);
        String base = p.getString("apiBase", "");
        String token = p.getString("token", "");
        String day = p.getString("dayId", null);
        if (day == null || base == null || !base.startsWith("http") || token == null || token.isEmpty()) return;
        JSONArray batch;
        synchronized (lock) {
            batch = readQueue(this);
        }
        if (batch.length() == 0) return;
        JSONArray part = new JSONArray();
        for (int i = 0; i < Math.min(500, batch.length()); i++) part.put(batch.opt(i));
        HttpURLConnection c = null;
        try {
            JSONObject body = new JSONObject();
            body.put("day_id", day);
            body.put("points", part);
            float battery = batteryLevel();
            if (battery >= 0) body.put("battery", battery);
            c = (HttpURLConnection) new URL(base + "/api/v1/people/day/points").openConnection();
            c.setRequestMethod("POST");
            c.setConnectTimeout(15_000);
            c.setReadTimeout(20_000);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + token);
            try (OutputStream out = c.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int code = c.getResponseCode();
            if (code == 200 || code == 409 || code == 404) {
                synchronized (lock) {
                    JSONArray q = readQueue(this);
                    JSONArray rest = new JSONArray();
                    for (int i = part.length(); i < q.length(); i++) rest.put(q.opt(i));
                    writeQueue(this, rest);
                }
            }
            // The day was ended (on this phone or elsewhere), or is gone: stop recording.
            if (code == 409 || code == 404) finish(this);
        } catch (Exception e) {
            // No signal: try again next time; the positions wait on the phone.
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /**
     * Ask the MITHRA server whether this day is also shared with Mappls InTouch, and with which credentials. The
     * service asks by itself, so that they never pass through the web page (Capacitor logs plugin calls).
     */
    private void syncIntouch() {
        SharedPreferences p = prefs(this);
        String base = p.getString("apiBase", "");
        String token = p.getString("token", "");
        String day = p.getString("dayId", null);
        if (day == null || base == null || !base.startsWith("http") || token == null || token.isEmpty()) return;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/api/v1/people/day/intouch").openConnection();
            c.setConnectTimeout(15_000);
            c.setReadTimeout(20_000);
            c.setUseCaches(false);
            c.setRequestProperty("Authorization", "Bearer " + token);
            if (c.getResponseCode() != 200) return;
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            try (InputStream in = c.getInputStream()) {
                byte[] part = new byte[2048];
                for (int n; (n = in.read(part)) > 0; ) body.write(part, 0, n);
            }
            JSONObject r = new JSONObject(new String(body.toByteArray(), StandardCharsets.UTF_8));
            if (r.optBoolean("enabled")) Intouch.start(this, day, r.getString("client_id"), r.getString("client_secret"), r.getString("device"));
            else Intouch.stop();
        } catch (Exception e) {
            // No signal, or a server without InTouch: MITHRA's own recording carries on, and this is tried again later.
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private float batteryLevel() {
        BatteryManager bm = (BatteryManager) getSystemService(Context.BATTERY_SERVICE);
        int pct = bm == null ? -1 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        return pct < 0 || pct > 100 ? -1 : pct / 100f;
    }

    static JSONArray readQueue(Context c) {
        File f = new File(c.getFilesDir(), QUEUE_FILE);
        if (!f.exists()) return new JSONArray();
        try {
            return new JSONArray(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    static void writeQueue(Context c, JSONArray q) {
        File f = new File(c.getFilesDir(), QUEUE_FILE);
        if (q.length() == 0) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
            return;
        }
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(q.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            // Storage full: the positions in memory are lost; recording carries on.
        }
    }

    static int queued(Context c) {
        return readQueue(c).length();
    }

    /** End of the day: forget the day and stop. */
    static void finish(Context c) {
        prefs(c).edit().remove("dayId").remove("token").apply();
        Intouch.stop();
        c.stopService(new Intent(c, TrackerService.class));
    }

    @Override
    public void onDestroy() {
        running = false;
        if (locations != null) locations.removeUpdates(listener);
        if (handler != null) handler.removeCallbacksAndMessages(null);
        if (worker != null) worker.quitSafely();
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }
}
