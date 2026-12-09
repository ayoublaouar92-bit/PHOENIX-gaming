package com.noxus.arena.manager;

import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.text.TextUtils;
import android.widget.Button;
import android.widget.EditText;
import android.widget.Toast;

import androidx.appcompat.app.AppCompatActivity;

public class SetupActivity extends AppCompatActivity {
    static final String PREFS = "noxus";
    static final String KEY_URL = "managerUrl";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String saved = prefs.getString(KEY_URL, "");
        boolean forceSetup = getIntent().getBooleanExtra("forceSetup", false);
        if (!forceSetup && !TextUtils.isEmpty(saved)) {
            openManager(saved);
            return;
        }

        setContentView(R.layout.activity_setup);
        EditText urlInput = findViewById(R.id.urlInput);
        Button openButton = findViewById(R.id.openButton);
        urlInput.setText(saved);

        openButton.setOnClickListener(v -> {
            String url = urlInput.getText().toString().trim().replaceAll("/+$", "");
            if (TextUtils.isEmpty(url) || !(url.startsWith("http://") || url.startsWith("https://"))) {
                Toast.makeText(this, "Enter a full link starting with http:// or https://", Toast.LENGTH_LONG).show();
                return;
            }
            prefs.edit().putString(KEY_URL, url).apply();
            openManager(url);
        });
    }

    private void openManager(String url) {
        Intent intent = new Intent(this, MainActivity.class);
        intent.putExtra("url", url);
        startActivity(intent);
        finish();
    }
}
