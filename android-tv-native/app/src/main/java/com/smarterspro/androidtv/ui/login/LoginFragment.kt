package com.smarterspro.androidtv.ui.login

import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
import com.smarterspro.androidtv.R
import com.smarterspro.androidtv.databinding.FragmentLoginBinding
import com.smarterspro.androidtv.ui.MainActivity
import com.smarterspro.androidtv.ui.adapters.ProfileAdapter
import kotlinx.coroutines.launch

class LoginFragment : Fragment() {

    private var _binding: FragmentLoginBinding? = null
    private val binding get() = _binding!!
    private val mainActivity get() = requireActivity() as MainActivity

    private lateinit var profileAdapter: ProfileAdapter
    private var isM3uMode: Boolean = false
    private var isXtreamUnlocked: Boolean = false
    private var isSubmitting: Boolean = false

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?
    ): View {
        _binding = FragmentLoginBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)

        profileAdapter = ProfileAdapter { profile ->
            viewLifecycleOwner.lifecycleScope.launch {
                val activated = mainActivity.app.repository.activateProfile(profile.id)
                if (activated != null) {
                    mainActivity.onProfileActivated(activated)
                }
            }
        }
        binding.rvProfiles.apply {
            layoutManager = LinearLayoutManager(requireContext())
            adapter = profileAdapter
            itemAnimator = null
        }

        binding.btnModeXtream.setOnClickListener {
            if (!isXtreamUnlocked) {
                setMode(false)
                promptUnlockXtream()
            } else {
                setMode(false)
            }
        }
        binding.btnUnlockXtream.setOnClickListener { promptUnlockXtream() }
        binding.btnModeM3u.setOnClickListener { setMode(true) }
        binding.btnLoginSubmit.setOnClickListener { submitLogin() }

        setupMacCard()
        setupParentalPinCard()
        setMode(false)
        loadProfiles()
    }

    private fun setupParentalPinCard() {
        refreshPinUi()
        binding.btnSetOrChangePin.setOnClickListener {
            mainActivity.app.parentalManager.promptSetOrChangePin(requireContext()) {
                refreshPinUi()
            }
        }
        binding.btnClearPin.setOnClickListener {
            mainActivity.app.parentalManager.promptVerifyPin(
                context = requireContext(),
                title = "Şifreyi Kaldır",
                subtitle = "Ebeveyn şifresini kaldırmak için mevcut şifreyi girin:"
            ) {
                mainActivity.app.parentalManager.clearPin()
                refreshPinUi()
                Toast.makeText(requireContext(), "Ebeveyn şifresi kaldırıldı.", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun refreshPinUi() {
        val b = _binding ?: return
        val hasPin = mainActivity.app.parentalManager.hasPin()
        if (hasPin) {
            b.tvPinStatus.text = "Ebeveyn şifresi aktif (••••). Kilitli kanal, film ve kategoriler şifre ile korunuyor."
            b.btnSetOrChangePin.text = "Şifre Değiştir"
            b.btnClearPin.visibility = View.VISIBLE
        } else {
            b.tvPinStatus.text = "Ebeveyn şifresi henüz belirlenmedi. Kanal, film veya kategoriye uzun basarak kilitleyebilirsiniz."
            b.btnSetOrChangePin.text = "Şifre Belirle"
            b.btnClearPin.visibility = View.GONE
        }
    }

    private fun setupMacCard() {
        val identity = mainActivity.app.macManager.getDeviceIdentity()
        binding.tvDeviceMac.text = identity.macAddress
        binding.tvMacPanelStatus.text = mainActivity.lastMacStatusMessage

        binding.btnSyncMacPanel.setOnClickListener {
            binding.tvMacPanelStatus.text = "MAC Paneli kontrol ediliyor..."
            mainActivity.triggerMacSyncNow(forceReload = true)
        }

        binding.btnToggleEditMac.setOnClickListener {
            val showing = binding.macEditRow.visibility == View.VISIBLE
            binding.macEditRow.visibility = if (showing) View.GONE else View.VISIBLE
            if (!showing) {
                val current = mainActivity.app.macManager.getDeviceIdentity().macAddress
                val prefill = if (current.contains(':')) "" else current
                binding.etCustomMac.setText(prefill)
                binding.etCustomMac.setSelection(prefill.length)
                binding.etCustomMac.requestFocus()
            }
        }

        binding.btnSaveCustomMac.setOnClickListener {
            val raw = binding.etCustomMac.text?.toString().orEmpty().trim()
            val updated = mainActivity.app.macManager.setCustomMacAddress(raw)
            if (updated == null) {
                binding.tvMacPanelStatus.text = "Hem harf hem rakam içeren bir kod girin (örn: GNCR2026A1)."
                return@setOnClickListener
            }
            mainActivity.app.macManager.clearLastSyncedSignature()
            binding.tvDeviceMac.text = updated.macAddress
            binding.macEditRow.visibility = View.GONE
            binding.tvMacPanelStatus.text = "Kod (${updated.macAddress}) kaydedildi. Panelden çalma listesi çekiliyor..."
            mainActivity.triggerMacSyncNow(forceReload = true)
        }
    }

    fun updateMacStatus(message: String) {
        _binding?.tvMacPanelStatus?.text = message
        _binding?.tvDeviceMac?.text = mainActivity.app.macManager.getDeviceIdentity().macAddress
        if (_binding != null) {
            loadProfiles()
        }
    }

    private fun setMode(m3u: Boolean) {
        isM3uMode = m3u
        val showXtreamLock = !m3u && !isXtreamUnlocked
        binding.btnModeXtream.isSelected = !m3u
        binding.btnModeM3u.isSelected = m3u
        binding.btnModeXtream.text = if (isXtreamUnlocked) "Xtream Codes API" else "🔒 Xtream Codes API"

        binding.xtreamLockBox.visibility = if (showXtreamLock) View.VISIBLE else View.GONE
        binding.etProfileName.visibility = if (showXtreamLock) View.GONE else View.VISIBLE
        binding.xtreamFields.visibility = if (!m3u && isXtreamUnlocked) View.VISIBLE else View.GONE
        binding.etM3uUrl.visibility = if (m3u) View.VISIBLE else View.GONE
        binding.btnLoginSubmit.visibility = if (showXtreamLock) View.GONE else View.VISIBLE
        if (showXtreamLock) {
            binding.tvLoginStatus.visibility = View.GONE
        }
    }

    private fun promptUnlockXtream(onUnlocked: (() -> Unit)? = null) {
        val ctx = context ?: return
        val container = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            val pad = (20 * ctx.resources.displayMetrics.density).toInt()
            setPadding(pad, pad / 2, pad, pad / 2)
        }
        val input = EditText(ctx).apply {
            hint = "Erişim şifresini girin"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD
            filters = arrayOf(InputFilter.LengthFilter(8))
            gravity = Gravity.CENTER
            textSize = 18f
            imeOptions = EditorInfo.IME_ACTION_DONE
            setTextColor(ContextCompat.getColor(ctx, R.color.tv_text_primary))
            setHintTextColor(ContextCompat.getColor(ctx, R.color.tv_text_muted))
            setBackgroundResource(R.drawable.bg_tv_input)
            val hPad = (14 * ctx.resources.displayMetrics.density).toInt()
            val vPad = (10 * ctx.resources.displayMetrics.density).toInt()
            setPadding(hPad, vPad, hPad, vPad)
        }
        container.addView(input)

        val dialog = AlertDialog.Builder(ctx, R.style.Theme_GncrTv_Dialog)
            .setTitle("🔒 Xtream Giriş Şifresi")
            .setMessage("Xtream Codes girişini açmak için şifreyi girin:")
            .setView(container)
            .setPositiveButton("Giriş", null)
            .setNegativeButton("İptal", null)
            .create()

        fun verify() {
            val entered = input.text?.toString()?.trim().orEmpty()
            if (entered == XTREAM_ACCESS_PIN) {
                isXtreamUnlocked = true
                dialog.dismiss()
                if (_binding != null) {
                    setMode(false)
                    binding.etProfileName.requestFocus()
                }
                Toast.makeText(ctx, "Xtream girişi açıldı.", Toast.LENGTH_SHORT).show()
                onUnlocked?.invoke()
            } else {
                input.setText("")
                Toast.makeText(ctx, "Hatalı şifre! Tekrar deneyin.", Toast.LENGTH_SHORT).show()
            }
        }

        input.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE) {
                verify()
                true
            } else {
                false
            }
        }

        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE)?.setOnClickListener { verify() }
            input.requestFocus()
        }
        dialog.show()
    }

    private fun loadProfiles() {
        viewLifecycleOwner.lifecycleScope.launch {
            val profiles = mainActivity.app.repository.getAllProfiles()
            if (_binding == null) return@launch
            binding.tvNoProfiles.visibility = if (profiles.isEmpty()) View.VISIBLE else View.GONE
            profileAdapter.submitList(profiles)
        }
    }

    private fun submitLogin() {
        if (isSubmitting) return
        if (!isM3uMode && !isXtreamUnlocked) {
            promptUnlockXtream { submitLogin() }
            return
        }
        val name = binding.etProfileName.text?.toString().orEmpty().trim()
        val server = binding.etServerUrl.text?.toString().orEmpty().trim()
        val user = binding.etUsername.text?.toString().orEmpty().trim()
        val pass = binding.etPassword.text?.toString().orEmpty().trim()
        val m3uUrl = binding.etM3uUrl.text?.toString().orEmpty().trim()

        if (!isM3uMode && (server.isBlank() || user.isBlank() || pass.isBlank())) {
            showStatus("Sunucu URL, kullanıcı adı ve şifre gereklidir.")
            return
        }
        if (isM3uMode && m3uUrl.isBlank()) {
            showStatus("Geçerli bir M3U URL giriniz.")
            return
        }

        isSubmitting = true
        binding.btnLoginSubmit.isEnabled = false
        showStatus("Bağlanılıyor ve kategoriler alınıyor...")

        viewLifecycleOwner.lifecycleScope.launch {
            try {
                val profile = if (!isM3uMode) {
                    mainActivity.app.repository.loginXtreamAndSyncCategories(
                        name = name,
                        serverUrl = server,
                        username = user,
                        password = pass
                    )
                } else {
                    mainActivity.app.repository.loginM3uAndSync(
                        name = name,
                        m3uUrl = m3uUrl
                    )
                }
                if (_binding == null) return@launch
                mainActivity.onProfileActivated(profile)
            } catch (e: Exception) {
                showStatus(e.message ?: "Giriş yapılamadı. Bilgileri kontrol edin.")
            } finally {
                isSubmitting = false
                _binding?.btnLoginSubmit?.isEnabled = true
            }
        }
    }

    private fun showStatus(msg: String) {
        _binding?.tvLoginStatus?.apply {
            text = msg
            visibility = View.VISIBLE
        }
    }

    override fun onDestroyView() {
        _binding = null
        super.onDestroyView()
    }

    companion object {
        private const val XTREAM_ACCESS_PIN = "2189"
    }
}
