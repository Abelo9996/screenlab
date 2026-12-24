package org.example.screenlabprobe;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.view.View;
import android.webkit.WebView;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.BufferedReader;
import java.io.InputStreamReader;

// Disposable runner fixture. Requests authorization only and never opens the microphone.
public final class Probe extends Activity {
    private TextView result;
    private LinearLayout layout;
    private void button(String label, View.OnClickListener click) {
        Button button = new Button(this);
        button.setAllCaps(false);
        button.setText(label);
        button.setOnClickListener(click);
        layout.addView(button);
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        result = new TextView(this);
        result.setText("Ready");
        layout.addView(result);
        button("Ask for microphone", v ->
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 1));
        button("Choose document", v -> {
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            pick.setType("text/plain");
            pick.putExtra(DocumentsContract.EXTRA_INITIAL_URI, Uri.parse(
                "content://com.android.externalstorage.documents/document/primary%3ADownload"));
            startActivityForResult(pick, 2);
        });
        button("Long page", v -> {
            WebView page = new WebView(this);
            setContentView(page);
            page.loadDataWithBaseURL(null, "<meta name='viewport' content='width=device-width'>" +
                "<style>body{margin:0}div{height:80vh}footer{height:40vh;background:#00ba85}</style>" +
                "<div>First</div><div>Second</div><div>Third</div><div>Fourth</div>" +
                "<footer>End of document</footer>", "text/html", "UTF-8", null);
        });
        setContentView(layout);
    }
    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        if (request == 1 && grants.length == 1)
            result.setText(grants[0] == PackageManager.PERMISSION_GRANTED ? "Access granted" : "Access refused");
    }
    @Override protected void onActivityResult(int request, int code, Intent data) {
        if (request != 2 || code != RESULT_OK || data == null) return;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
            getContentResolver().openInputStream(data.getData()), "UTF-8"))) {
            result.setText("screenlab-check".equals(reader.readLine()) ? "Document verified" : "Wrong document");
        } catch (Exception failure) {
            result.setText("Read failed");
        }
    }
}
