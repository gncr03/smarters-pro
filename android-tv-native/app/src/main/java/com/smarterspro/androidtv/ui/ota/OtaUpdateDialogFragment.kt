package com.smarterspro.androidtv.ui.ota

import android.app.Dialog
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.Window
import androidx.fragment.app.DialogFragment
import androidx.lifecycle.lifecycleScope
import com.smarterspro.androidtv.data.network.OtaManifest
import com.smarterspro.androidtv.databinding.DialogOtaUpdateBinding
import com.smarterspro.androidtv.ui.MainActivity
import kotlinx.coroutines.launch

class OtaUpdateDialogFragment : DialogFragment() {

    private var _binding: DialogOtaUpdateBinding? = null
    private val binding get() = _binding!!
    private val mainActivity get() = requireActivity() as MainActivity

    private var remoteManifest: OtaManifest? = null
    private var isDownloading: Boolean = false

    override fun onCreateDialog(savedInstanceState: Bundle?): Dialog {
        val dialog = Dialog(requireContext())
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)
        _binding = DialogOtaUpdateBinding.inflate(LayoutInflater.from(requireContext()))
        dialog.setContentView(binding.root)
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
        setupUi()
        return dialog
    }

    private fun setupUi() {
        val ota = mainActivity.app.otaManager
        val curCode = ota.currentVersionCode()
        val curName = ota.currentVersionName()
        binding.tvCurrentVer.text = "v$curName ($curCode)"

        binding.btnOtaClose.setOnClickListener {
            if (!isDownloading) dismissAllowingStateLoss()
        }

        binding.btnOtaAction.setOnClickListener {
            val manifest = remoteManifest
            if (manifest != null && manifest.versionCode > curCode) {
                startDownload(manifest.apkUrl)
            } else {
                checkRemoteVersion()
            }
        }

        checkRemoteVersion()
    }

    private fun checkRemoteVersion() {
        val ota = mainActivity.app.otaManager
        val curCode = ota.currentVersionCode()
        binding.tvOtaSubtitle.text = "GitHub sürüm bilgisi kontrol ediliyor..."
        binding.btnOtaAction.visibility = View.GONE

        lifecycleScope.launch {
            val remote = ota.fetchLatestManifest()
            if (_binding == null) return@launch
            remoteManifest = remote

            if (remote == null) {
                binding.tvOtaTitle.text = "Uygulama Güncelleme"
                binding.tvOtaSubtitle.text = "Güncelleme sunucusuna ulaşılamadı. İnternet bağlantınızı kontrol edin."
                binding.tvRemoteVer.text = "—"
                binding.btnOtaAction.text = "Tekrar Kontrol Et"
                binding.btnOtaAction.visibility = View.VISIBLE
                binding.btnOtaAction.requestFocus()
                return@launch
            }

            binding.tvRemoteVer.text = "v${remote.versionName} (${remote.versionCode})"
            if (remote.releaseNotes.isNotBlank()) {
                binding.tvOtaNotes.text = remote.releaseNotes
                binding.tvOtaNotes.visibility = View.VISIBLE
            }

            if (remote.versionCode > curCode) {
                binding.tvOtaTitle.text = "Yeni Güncelleme Var"
                binding.tvOtaSubtitle.text = "Daha hızlı yeni sürüm indirilebilir."
                binding.btnOtaAction.text = "Şimdi Güncelle"
                binding.btnOtaAction.visibility = View.VISIBLE
                binding.btnOtaAction.requestFocus()
            } else {
                // Up to date: NEVER show an "APK Yeniden İndir" button
                binding.tvOtaTitle.text = "Uygulama Güncel"
                binding.tvOtaSubtitle.text = "Uygulamanız şu anda en güncel sürümde."
                binding.btnOtaAction.visibility = View.GONE
                binding.btnOtaClose.requestFocus()
            }
        }
    }

    private fun startDownload(apkUrl: String) {
        if (isDownloading) return
        isDownloading = true
        binding.btnOtaAction.isEnabled = false
        binding.btnOtaClose.isEnabled = false
        binding.pbOtaProgress.visibility = View.VISIBLE
        binding.pbOtaProgress.progress = 0
        binding.tvOtaProgressLabel.visibility = View.VISIBLE
        binding.tvOtaProgressLabel.text = "İndiriliyor... %0"

        lifecycleScope.launch {
            val result = mainActivity.app.otaManager.downloadAndInstall(apkUrl) { pct ->
                if (_binding != null) {
                    binding.pbOtaProgress.progress = pct
                    binding.tvOtaProgressLabel.text = "İndiriliyor... %$pct"
                }
            }
            isDownloading = false
            if (_binding == null) return@launch
            binding.btnOtaClose.isEnabled = true

            result.onSuccess { startedInstall ->
                if (startedInstall) {
                    binding.tvOtaProgressLabel.text = "Kurulum ekranı açılıyor..."
                } else {
                    binding.tvOtaProgressLabel.text = "Bilinmeyen kaynak iznini açtıktan sonra tekrar deneyin."
                    binding.btnOtaAction.isEnabled = true
                }
            }.onFailure { err ->
                binding.tvOtaProgressLabel.text = err.message ?: "İndirme hatası."
                binding.btnOtaAction.text = "Tekrar Dene"
                binding.btnOtaAction.isEnabled = true
            }
        }
    }

    override fun onDestroyView() {
        _binding = null
        super.onDestroyView()
    }

    companion object {
        fun newInstance(autoTriggered: Boolean): OtaUpdateDialogFragment {
            return OtaUpdateDialogFragment().apply {
                arguments = Bundle().apply {
                    putBoolean("auto", autoTriggered)
                }
            }
        }
    }
}
