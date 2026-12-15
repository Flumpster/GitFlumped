package app.flumpd;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Map;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Credential store (what keytar is on desktop): AES-GCM with a key held in the Android Keystore. */
final class Secure {
    private static final String ALIAS = "flumpd_secure_v1";
    private final SharedPreferences prefs;

    Secure(Context ctx) {
        prefs = ctx.getSharedPreferences("secure", Context.MODE_PRIVATE);
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            return (SecretKey) ks.getKey(ALIAS, null);
        }
        KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        kg.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return kg.generateKey();
    }

    private String enc(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = c.getIV();
        byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        byte[] all = new byte[iv.length + ct.length];
        System.arraycopy(iv, 0, all, 0, iv.length);
        System.arraycopy(ct, 0, all, iv.length, ct.length);
        return Base64.encodeToString(all, Base64.NO_WRAP);
    }

    private String dec(String stored) throws Exception {
        byte[] all = Base64.decode(stored, Base64.NO_WRAP);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 0, 12));
        return new String(c.doFinal(all, 12, all.length - 12), StandardCharsets.UTF_8);
    }

    private static String k(String service, String account) {
        return service + "\u0000" + account;
    }

    synchronized Object get(String service, String account) throws Exception {
        String v = prefs.getString(k(service, account), null);
        if (v == null) return JSONObject.NULL;
        try {
            return dec(v);
        } catch (Exception e) {
            return JSONObject.NULL;
        }
    }

    synchronized void set(String service, String account, String password) throws Exception {
        prefs.edit().putString(k(service, account), enc(password)).apply();
    }

    synchronized boolean delete(String service, String account) {
        String key = k(service, account);
        boolean had = prefs.contains(key);
        prefs.edit().remove(key).apply();
        return had;
    }

    synchronized JSONArray list(String service) throws Exception {
        JSONArray out = new JSONArray();
        String prefix = service + "\u0000";
        for (Map.Entry<String, ?> e : prefs.getAll().entrySet()) {
            if (!e.getKey().startsWith(prefix)) continue;
            try {
                JSONObject o = new JSONObject();
                o.put("account", e.getKey().substring(prefix.length()));
                o.put("password", dec((String) e.getValue()));
                out.put(o);
            } catch (Exception ignored) {
                // an entry that can no longer be decrypted is skipped
            }
        }
        return out;
    }
}
