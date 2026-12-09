package com.zama.assistant;

import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.Uri;
import android.provider.MediaStore;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.List;

/** Phone helper actions. Every action is either a plain system setting (torch, volume) or opens another app
 *  with a draft that the user must send or confirm there. No calls or messages are sent from here. */
@CapacitorPlugin(name = "PhoneBridge")
public class PhoneBridgePlugin extends Plugin {
    private String torchId = null;

    private void ok(PluginCall c, String msg) { JSObject o = new JSObject(); o.put("ok", true); o.put("message", msg); c.resolve(o); }
    private void fail(PluginCall c, String msg) { JSObject o = new JSObject(); o.put("ok", false); o.put("message", msg); c.resolve(o); }

    @PluginMethod
    public void torch(PluginCall call) {
        try {
            CameraManager cm = (CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
            if (torchId == null) {
                for (String id : cm.getCameraIdList()) {
                    Boolean f = cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                    if (f != null && f) { torchId = id; break; }
                }
            }
            if (torchId == null) { fail(call, "This phone has no flashlight."); return; }
            boolean on = call.getBoolean("on", true);
            cm.setTorchMode(torchId, on);
            ok(call, on ? "Flashlight on." : "Flashlight off.");
        } catch (Exception e) { fail(call, "Could not change the flashlight."); }
    }

    @PluginMethod
    public void volume(PluginCall call) {
        try {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            String d = call.getString("direction", "up");
            int s = AudioManager.STREAM_MUSIC;
            if ("up".equals(d)) am.adjustStreamVolume(s, AudioManager.ADJUST_RAISE, AudioManager.FLAG_SHOW_UI);
            else if ("down".equals(d)) am.adjustStreamVolume(s, AudioManager.ADJUST_LOWER, AudioManager.FLAG_SHOW_UI);
            else if ("mute".equals(d)) am.adjustStreamVolume(s, AudioManager.ADJUST_MUTE, AudioManager.FLAG_SHOW_UI);
            else if ("max".equals(d)) am.setStreamVolume(s, am.getStreamMaxVolume(s), AudioManager.FLAG_SHOW_UI);
            else { fail(call, "Unknown volume command."); return; }
            ok(call, "Volume " + d + ".");
        } catch (Exception e) { fail(call, "Could not change the volume on this phone."); }
    }

    private String known(String n) {
        switch (n) {
            case "youtube": return "com.google.android.youtube";
            case "whatsapp": return "com.whatsapp";
            case "instagram": return "com.instagram.android";
            case "chrome": return "com.android.chrome";
            case "maps": return "com.google.android.apps.maps";
            case "gmail": return "com.google.android.gm";
            case "facebook": return "com.facebook.katana";
            case "telegram": return "org.telegram.messenger";
            case "play store": case "playstore": return "com.android.vending";
            default: return null;
        }
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        String name = call.getString("name", "").trim().toLowerCase();
        if (name.isEmpty()) { fail(call, "Tell me which app."); return; }
        try {
            Context ctx = getContext();
            Intent i = null;
            if (name.equals("camera")) i = new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA);
            else if (name.equals("settings")) i = new Intent(Settings.ACTION_SETTINGS);
            else {
                PackageManager pm = ctx.getPackageManager();
                String pkg = known(name);
                if (pkg != null) i = pm.getLaunchIntentForPackage(pkg);
                if (i == null) {
                    Intent main = new Intent(Intent.ACTION_MAIN); main.addCategory(Intent.CATEGORY_LAUNCHER);
                    List<android.content.pm.ResolveInfo> apps = pm.queryIntentActivities(main, 0);
                    for (android.content.pm.ResolveInfo r : apps) {
                        String label = String.valueOf(r.loadLabel(pm)).toLowerCase();
                        if (label.equals(name) || label.contains(name)) { i = pm.getLaunchIntentForPackage(r.activityInfo.packageName); break; }
                    }
                }
            }
            if (i == null) { fail(call, "I could not find an app called " + name + " on this phone."); return; }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(i);
            ok(call, "Opening " + name + ".");
        } catch (Exception e) { fail(call, "Could not open that app."); }
    }

    @PluginMethod
    public void dial(PluginCall call) {
        String n = call.getString("number", "").replaceAll("[^0-9+]", "");
        if (n.length() < 3) { fail(call, "Tell me a valid number."); return; }
        try { Intent i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + n)); i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getContext().startActivity(i); ok(call, "Dialer opened with " + n + ". Press the call button yourself."); }
        catch (Exception e) { fail(call, "Could not open the dialer."); }
    }

    @PluginMethod
    public void smsDraft(PluginCall call) {
        String n = call.getString("number", "").replaceAll("[^0-9+]", "");
        String t = call.getString("text", "");
        try { Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + n)); i.putExtra("sms_body", t); i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getContext().startActivity(i); ok(call, "Message draft opened. Press send yourself."); }
        catch (Exception e) { fail(call, "Could not open messages."); }
    }
}
