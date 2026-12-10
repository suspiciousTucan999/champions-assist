package com.champassist.app;

import android.graphics.Bitmap;
import android.graphics.Rect;

import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.concurrent.Executor;

/** On-device Korean text recognition (ML Kit, model bundled in the APK). Nothing leaves the phone. */
final class Ocr {
    interface Done {
        void result(String json);
    }

    private final TextRecognizer recognizer =
            TextRecognition.getClient(new KoreanTextRecognizerOptions.Builder().build());

    /**
     * Reads the text lines of bmp and reports them as the JSON frame overlay.js expects:
     * {w, h, ts, lines: [{t, b: [x0, y0, x1, y1]}], ov: [x0, y0, x1, y1]} in screen pixels.
     * bmp may be a scaled copy of the screen; scale maps its pixels back to screen pixels.
     * ov is where our own panel or bubble was, so its text can be ignored.
     */
    void read(Bitmap bmp, float scale, int screenW, int screenH, int[] ov, Executor ex, Done done) {
        recognizer.process(InputImage.fromBitmap(bmp, 0))
                .addOnSuccessListener(ex, text -> done.result(toJson(text, scale, screenW, screenH, ov)))
                .addOnFailureListener(ex, e -> done.result(null));
    }

    private static String toJson(Text text, float scale, int w, int h, int[] ov) {
        try {
            JSONArray lines = new JSONArray();
            for (Text.TextBlock block : text.getTextBlocks()) {
                for (Text.Line line : block.getLines()) {
                    Rect r = line.getBoundingBox();
                    if (r == null) continue;
                    JSONArray box = new JSONArray();
                    box.put(Math.round(r.left * scale));
                    box.put(Math.round(r.top * scale));
                    box.put(Math.round(r.right * scale));
                    box.put(Math.round(r.bottom * scale));
                    JSONObject o = new JSONObject();
                    o.put("t", line.getText());
                    o.put("b", box);
                    lines.put(o);
                }
            }
            JSONObject fr = new JSONObject();
            fr.put("w", w);
            fr.put("h", h);
            fr.put("ts", System.currentTimeMillis());
            fr.put("lines", lines);
            if (ov != null) {
                JSONArray a = new JSONArray();
                for (int v : ov) a.put(v);
                fr.put("ov", a);
            }
            return fr.toString();
        } catch (JSONException e) {
            return null;
        }
    }

    void close() {
        recognizer.close();
    }
}
