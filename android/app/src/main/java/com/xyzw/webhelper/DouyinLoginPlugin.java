package com.xyzw.webhelper;

import android.content.Intent;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 抖音登录态获取插件（前端名 `DouyinLogin`）。
 *
 * 前端在 APK 里调用 start()，打开 {@link DouyinLoginActivity} 内嵌真实抖音登录页，
 * 用户扫码登录后由 Activity 从 CookieManager 取出 sessionid 回传。
 * 扫码请求由系统 WebView（Chrome 内核）发出，因此不会触发 2046 风控。
 */
@CapacitorPlugin(name = "DouyinLogin")
public class DouyinLoginPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        try {
            Intent intent = new Intent(getContext(), DouyinLoginActivity.class);
            startActivityForResult(call, intent, "onLoginResult");
        } catch (Exception e) {
            call.reject("打开抖音登录窗口失败：" + e.getMessage());
        }
    }

    @ActivityCallback
    private void onLoginResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        Intent data = result == null ? null : result.getData();
        String sessionid = data == null ? null : data.getStringExtra(DouyinLoginActivity.EXTRA_SESSION_ID);
        boolean ok = sessionid != null && !sessionid.trim().isEmpty();

        JSObject ret = new JSObject();
        ret.put("cancelled", !ok);
        if (ok) ret.put("sessionid", sessionid.trim());
        call.resolve(ret);
    }
}
