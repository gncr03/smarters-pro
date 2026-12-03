package com.smarterspro.androidtv;

import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private long lastBackDispatchMs = 0L;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Lock strictly to Landscape orientation for Android TV
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);

        // Keep TV screen awake during playback & never auto-open soft keyboard
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setSoftInputMode(
            WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN
                | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
        );
        getWindow().getDecorView().setBackgroundColor(Color.BLACK);

        // Immersive fullscreen TV mode
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
        );

        // Allow automatic live TV / HLS playback without touch gesture & solid black canvas
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.BLACK);
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }

        // Route Android TV Remote KEYCODE_BACK to the web app's LIFO back stack first
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                dispatchBackToWeb();
            }
        });
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        // Some Android TV / Bluetooth remotes send KEYCODE_ESCAPE instead of KEYCODE_BACK
        if (event.getKeyCode() == KeyEvent.KEYCODE_ESCAPE) {
            if (event.getAction() == KeyEvent.ACTION_UP) {
                dispatchBackToWeb();
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    private void dispatchBackToWeb() {
        long now = SystemClock.uptimeMillis();
        if (now - lastBackDispatchMs < 200L) {
            return;
        }
        lastBackDispatchMs = now;

        if (this.bridge == null || this.bridge.getWebView() == null) {
            finish();
            return;
        }
        WebView webView = this.bridge.getWebView();
        webView.evaluateJavascript(
            "(function(){ return window.__SMARTERS_HANDLE_TV_BACK__ ? window.__SMARTERS_HANDLE_TV_BACK__() : 'exit'; })()",
            value -> {
                if (value == null || !value.contains("handled")) {
                    runOnUiThread(() -> finish());
                }
            }
        );
    }
}
