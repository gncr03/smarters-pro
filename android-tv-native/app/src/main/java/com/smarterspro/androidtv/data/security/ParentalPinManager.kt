package com.smarterspro.androidtv.data.security

import android.content.Context
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import com.smarterspro.androidtv.R
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Manages Parental Control PIN (salted SHA-256) + TV D-Pad dialogs for locking/favoriting items
 * and persists the last watched Live TV category/channel per profile so remote resume picks up
 * right where the user left off.
 */
class ParentalPinManager(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun hasPin(): Boolean = !prefs.getString(KEY_PIN_HASH, null).isNullOrBlank()

    fun setPin(pin: String): Boolean {
        val clean = pin.trim()
        if (clean.length < 4) return false
        val salt = ByteArray(16).apply { SecureRandom().nextBytes(this) }
            .joinToString("") { "%02x".format(it) }
        val hash = sha256("$salt:$clean")
        prefs.edit()
            .putString(KEY_PIN_SALT, salt)
            .putString(KEY_PIN_HASH, hash)
            .apply()
        return true
    }

    fun verifyPin(pin: String): Boolean {
        val salt = prefs.getString(KEY_PIN_SALT, null) ?: return false
        val stored = prefs.getString(KEY_PIN_HASH, null) ?: return false
        return sha256("$salt:${pin.trim()}") == stored
    }

    fun clearPin() {
        prefs.edit()
            .remove(KEY_PIN_SALT)
            .remove(KEY_PIN_HASH)
            .apply()
    }

    fun saveLastLiveChannel(profileId: String, categoryId: String, streamId: String) {
        prefs.edit()
            .putString("last_cat_$profileId", categoryId)
            .putString("last_stream_$profileId", streamId)
            .apply()
    }

    fun getLastLiveCategory(profileId: String): String? =
        prefs.getString("last_cat_$profileId", null)

    fun getLastLiveStreamId(profileId: String): String? =
        prefs.getString("last_stream_$profileId", null)

    fun isLowBandwidthModeEnabled(): Boolean =
        prefs.getBoolean(KEY_LOW_BANDWIDTH, false)

    fun setLowBandwidthModeEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_LOW_BANDWIDTH, enabled).apply()
    }

    /**
     * Prompts the user to verify the 4-digit parental PIN before accessing a locked item/category
     * or removing a lock.
     */
    fun promptVerifyPin(
        context: Context,
        title: String = "Şifre Gerekli",
        subtitle: String = "Devam etmek için ebeveyn şifresini girin:",
        onSuccess: () -> Unit
    ) {
        if (!hasPin()) {
            onSuccess()
            return
        }
        val input = buildPinEditText(context, "Şifre (en az 4 rakam)")
        val container = buildDialogContainer(context, subtitle, input)

        val dialog = AlertDialog.Builder(context, R.style.Theme_GncrTv_Dialog)
            .setTitle(title)
            .setView(container)
            .setPositiveButton("Onayla", null)
            .setNegativeButton("İptal", null)
            .create()

        dialog.setOnShowListener {
            input.requestFocus()
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val entered = input.text?.toString().orEmpty().trim()
                if (verifyPin(entered)) {
                    dialog.dismiss()
                    onSuccess()
                } else {
                    input.error = "Hatalı şifre"
                    input.setText("")
                }
            }
        }
        dialog.show()
    }

    /**
     * Prompts to create a new PIN (if none exists) or change the existing PIN (after verifying current PIN).
     */
    fun promptSetOrChangePin(
        context: Context,
        onPinSaved: () -> Unit
    ) {
        if (hasPin()) {
            promptVerifyPin(
                context = context,
                title = "Mevcut Şifreyi Doğrula",
                subtitle = "Yeni şifre belirlemek için mevcut şifrenizi girin:"
            ) {
                showCreatePinDialog(context, "Yeni Şifre Belirle", onPinSaved)
            }
        } else {
            showCreatePinDialog(context, "Ebeveyn Şifresi Belirle", onPinSaved)
        }
    }

    private fun showCreatePinDialog(
        context: Context,
        title: String,
        onPinSaved: () -> Unit
    ) {
        val pin1 = buildPinEditText(context, "Yeni şifre (4-8 rakam)")
        val pin2 = buildPinEditText(context, "Yeni şifre tekrar")
        val container = buildDialogContainer(
            context,
            "Kilitli kanal, film ve kategoriler için bir şifre belirleyin:",
            pin1,
            pin2
        )

        val dialog = AlertDialog.Builder(context, R.style.Theme_GncrTv_Dialog)
            .setTitle(title)
            .setView(container)
            .setPositiveButton("Kaydet", null)
            .setNegativeButton("İptal", null)
            .create()

        dialog.setOnShowListener {
            pin1.requestFocus()
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val p1 = pin1.text?.toString().orEmpty().trim()
                val p2 = pin2.text?.toString().orEmpty().trim()
                when {
                    p1.length < 4 -> pin1.error = "En az 4 rakam girin"
                    p1 != p2 -> pin2.error = "Şifreler eşleşmiyor"
                    else -> {
                        setPin(p1)
                        Toast.makeText(context, "Ebeveyn şifresi kaydedildi.", Toast.LENGTH_SHORT).show()
                        dialog.dismiss()
                        onPinSaved()
                    }
                }
            }
        }
        dialog.show()
    }

    /**
     * Long-press action menu for a channel, movie, or series item (Favorite + Lock/Unlock).
     */
    fun showItemActionDialog(
        context: Context,
        itemTitle: String,
        isFavorite: Boolean,
        isLocked: Boolean,
        onToggleFavorite: () -> Unit,
        onToggleLock: () -> Unit
    ) {
        val favLabel = if (isFavorite) "☆ Favorilerden Çıkar" else "★ Favorilere Ekle"
        val lockLabel = if (isLocked) "🔓 Kilidi Kaldır" else "🔒 Kilitle (Şifre Korumalı)"
        val options = arrayOf(favLabel, lockLabel)

        AlertDialog.Builder(context, R.style.Theme_GncrTv_Dialog)
            .setTitle(itemTitle)
            .setItems(options) { _, which ->
                when (which) {
                    0 -> onToggleFavorite()
                    1 -> handleLockAction(context, isLocked, onToggleLock)
                }
            }
            .setNegativeButton("Kapat", null)
            .show()
    }

    /**
     * Long-press action menu for a Category (Lock / Unlock).
     */
    fun showCategoryActionDialog(
        context: Context,
        categoryTitle: String,
        isLocked: Boolean,
        onToggleLock: () -> Unit
    ) {
        val lockLabel = if (isLocked) "🔓 Kategori Kilidini Kaldır" else "🔒 Kategoriyi Kilitle (Şifre Korumalı)"
        val options = arrayOf(lockLabel)

        AlertDialog.Builder(context, R.style.Theme_GncrTv_Dialog)
            .setTitle(categoryTitle)
            .setItems(options) { _, _ ->
                handleLockAction(context, isLocked, onToggleLock)
            }
            .setNegativeButton("Kapat", null)
            .show()
    }

    private fun handleLockAction(
        context: Context,
        isCurrentlyLocked: Boolean,
        onConfirmed: () -> Unit
    ) {
        if (isCurrentlyLocked) {
            promptVerifyPin(
                context = context,
                title = "Kilidi Kaldır",
                subtitle = "Kilidi kaldırmak için ebeveyn şifresini girin:",
                onSuccess = onConfirmed
            )
        } else {
            if (!hasPin()) {
                showCreatePinDialog(context, "Önce Ebeveyn Şifresi Belirleyin") {
                    onConfirmed()
                }
            } else {
                onConfirmed()
            }
        }
    }

    private fun buildPinEditText(context: Context, hintText: String): EditText {
        return EditText(context).apply {
            hint = hintText
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            filters = arrayOf(InputFilter.LengthFilter(8))
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundResource(R.drawable.bg_tv_input)
            setTextColor(ContextCompat.getColor(context, R.color.tv_text_primary))
            setHintTextColor(ContextCompat.getColor(context, R.color.tv_text_muted))
            setPadding(28, 20, 28, 20)
            textSize = 15f
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = 16
            }
        }
    }

    private fun buildDialogContainer(
        context: Context,
        subtitle: String,
        vararg inputs: EditText
    ): LinearLayout {
        return LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(44, 24, 44, 12)
            addView(
                TextView(context).apply {
                    text = subtitle
                    setTextColor(ContextCompat.getColor(context, R.color.tv_text_secondary))
                    textSize = 13f
                }
            )
            inputs.forEach { addView(it) }
        }
    }

    private fun sha256(value: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    companion object {
        private const val PREFS_NAME = "gncrtv_parental_prefs"
        private const val KEY_PIN_SALT = "pin_salt"
        private const val KEY_PIN_HASH = "pin_hash"
        private const val KEY_LOW_BANDWIDTH = "low_bandwidth_mode"
    }
}
