package com.smarterspro.androidtv.ui.adapters

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import com.bumptech.glide.load.engine.DiskCacheStrategy
import com.smarterspro.androidtv.R
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.databinding.ItemPosterBinding

class PosterAdapter(
    private val onClick: (MediaItemEntity) -> Unit,
    private val onFocused: (Int) -> Unit
) : ListAdapter<MediaItemEntity, PosterAdapter.VH>(DIFF) {

    inner class VH(private val binding: ItemPosterBinding) :
        RecyclerView.ViewHolder(binding.root) {
        fun bind(item: MediaItemEntity) {
            binding.tvPosterTitle.text = item.name
            val metaParts = ArrayList<String>(2)
            if (item.releaseYear.isNotBlank()) metaParts.add(item.releaseYear)
            if (item.rating.isNotBlank() && item.rating != "0") metaParts.add("★ ${item.rating}")
            binding.tvPosterMeta.text = metaParts.joinToString("  •  ")

            if (item.logoUrl.isNotBlank()) {
                Glide.with(binding.ivPoster)
                    .load(item.logoUrl)
                    .placeholder(R.drawable.ic_channel_placeholder)
                    .error(R.drawable.ic_channel_placeholder)
                    .diskCacheStrategy(DiskCacheStrategy.AUTOMATIC)
                    .override(220, 320)
                    .dontAnimate()
                    .into(binding.ivPoster)
            } else {
                Glide.with(binding.ivPoster).clear(binding.ivPoster)
                binding.ivPoster.setImageResource(R.drawable.ic_channel_placeholder)
            }

            binding.root.setOnClickListener {
                val pos = bindingAdapterPosition
                if (pos != RecyclerView.NO_POSITION) {
                    onClick(getItem(pos))
                }
            }

            binding.root.setOnFocusChangeListener { _, hasFocus ->
                if (hasFocus) {
                    val pos = bindingAdapterPosition
                    if (pos != RecyclerView.NO_POSITION) {
                        onFocused(pos)
                    }
                }
            }
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val binding = ItemPosterBinding.inflate(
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
        private val DIFF = object : DiffUtil.ItemCallback<MediaItemEntity>() {
            override fun areItemsTheSame(a: MediaItemEntity, b: MediaItemEntity): Boolean =
                a.streamId == b.streamId && a.mediaType == b.mediaType

            override fun areContentsTheSame(a: MediaItemEntity, b: MediaItemEntity): Boolean =
                a == b
        }
    }
}
