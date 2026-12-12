package com.smarterspro.androidtv.ui.login

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import androidx.fragment.app.Fragment
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.LinearLayoutManager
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

        binding.btnModeXtream.setOnClickListener { setMode(false) }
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
                binding.etCustomMac.setText(mainActivity.app.macManager.getDeviceIdentity().macAddress)
                binding.etCustomMac.requestFocus()
            }
        }

        binding.btnSaveCustomMac.setOnClickListener {
            val raw = binding.etCustomMac.text?.toString().orEmpty().trim()
            val updated = mainActivity.app.macManager.setCustomMacAddress(raw)
            if (updated == null) {
                binding.tvMacPanelStatus.text = "Geçerli bir 12 haneli MAC adresi girin (örn: A4:3B:9F:12:C8:55)."
                return@setOnClickListener
            }
            mainActivity.app.macManager.clearLastSyncedSignature()
            binding.tvDeviceMac.text = updated.macAddress
            binding.macEditRow.visibility = View.GONE
            binding.tvMacPanelStatus.text = "MAC kaydedildi. Panelden çalma listesi çekiliyor..."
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
        binding.btnModeXtream.isSelected = !m3u
        binding.btnModeM3u.isSelected = m3u
        binding.xtreamFields.visibility = if (m3u) View.GONE else View.VISIBLE
        binding.etM3uUrl.visibility = if (m3u) View.VISIBLE else View.GONE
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
}
