package com.smarterspro.androidtv.ui.adapters

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import com.smarterspro.androidtv.data.db.ProfileEntity
import com.smarterspro.androidtv.databinding.ItemProfileBinding

class ProfileAdapter(
    private val onClick: (ProfileEntity) -> Unit
) : ListAdapter<ProfileEntity, ProfileAdapter.VH>(DIFF) {

    inner class VH(private val binding: ItemProfileBinding) :
        RecyclerView.ViewHolder(binding.root) {
        fun bind(item: ProfileEntity) {
            binding.tvProfileName.text = if (item.isActive) "${item.name} (Aktif)" else item.name
            binding.tvProfileDetail.text = if (item.type == "xtream") {
                "${item.username} • ${item.serverUrl}"
            } else {
                item.m3uUrl
            }
            binding.root.isSelected = item.isActive
            binding.root.setOnClickListener { onClick(item) }
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val binding = ItemProfileBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false
        )
        return VH(binding)
    }

    override fun onBindViewHolder(holder: VH, position: Int) {
        holder.bind(getItem(position))
    }

    companion object {
        private val DIFF = object : DiffUtil.ItemCallback<ProfileEntity>() {
            override fun areItemsTheSame(a: ProfileEntity, b: ProfileEntity): Boolean =
                a.id == b.id

            override fun areContentsTheSame(a: ProfileEntity, b: ProfileEntity): Boolean =
                a == b
        }
    }
}
