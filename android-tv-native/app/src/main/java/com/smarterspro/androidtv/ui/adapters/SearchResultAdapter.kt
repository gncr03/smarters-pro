package com.smarterspro.androidtv.ui.adapters

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import com.bumptech.glide.load.engine.DiskCacheStrategy
import com.smarterspro.androidtv.R
import com.smarterspro.androidtv.data.db.MediaItemEntity
import com.smarterspro.androidtv.databinding.ItemSearchResultBinding

class SearchResultAdapter(
    private val onClick: (MediaItemEntity, Int) -> Unit,
    private val onFocused: (Int) -> Unit
) : ListAdapter<MediaItemEntity, SearchResultAdapter.VH>(DIFF) {

    inner class VH(private val binding: ItemSearchResultBinding) :
        RecyclerView.ViewHolder(binding.root) {

        fun bind(item: MediaItemEntity) {
            binding.tvResultTitle.text = item.name

            val ctx = binding.root.context
            when (item.mediaType) {
                "live" -> {
                    binding.tvResultBadge.text = "CANLI TV"
                    binding.tvResultBadge.setBackgroundColor(
                        ContextCompat.getColor(ctx, R.color.tv_live_red)
                    )
                    binding.tvResultBadge.setTextColor(
                        ContextCompat.getColor(ctx, R.color.tv_text_primary)
                    )
                    binding.tvResultMeta.text = "Kanal #${item.num}  •  Tam ekran izlemek için tıklayın"
                }

                "vod" -> {
                    binding.tvResultBadge.text = "FİLM"
                    binding.tvResultBadge.setBackgroundColor(
                        ContextCompat.getColor(ctx, R.color.tv_gold)
                    )
                    binding.tvResultBadge.setTextColor(
                        ContextCompat.getColor(ctx, R.color.tv_black)
                    )
                    val meta = buildList {
                        if (item.releaseYear.isNotBlank()) add(item.releaseYear)
                        if (item.rating.isNotBlank() && item.rating != "0") add("★ ${item.rating}")
                        if (item.containerExtension.isNotBlank()) add(item.containerExtension.uppercase())
                    }.joinToString("  •  ")
                    binding.tvResultMeta.text = meta.ifBlank { "Film" }
                }

                else -> {
                    binding.tvResultBadge.text = "DİZİ"
                    binding.tvResultBadge.setBackgroundColor(
                        ContextCompat.getColor(ctx, R.color.tv_teal_primary)
                    )
                    binding.tvResultBadge.setTextColor(
                        ContextCompat.getColor(ctx, R.color.tv_text_primary)
                    )
                    val meta = buildList {
                        if (item.releaseYear.isNotBlank()) add(item.releaseYear)
                        if (item.rating.isNotBlank() && item.rating != "0") add("★ ${item.rating}")
                    }.joinToString("  •  ")
                    binding.tvResultMeta.text = meta.ifBlank { "Dizi" }
                }
            }

            if (item.logoUrl.isNotBlank()) {
                Glide.with(binding.ivResultThumb)
                    .load(item.logoUrl)
                    .placeholder(R.drawable.ic_channel_placeholder)
                    .error(R.drawable.ic_channel_placeholder)
                    .diskCacheStrategy(DiskCacheStrategy.AUTOMATIC)
                    .override(96, 96)
                    .dontAnimate()
                    .into(binding.ivResultThumb)
            } else {
                Glide.with(binding.ivResultThumb).clear(binding.ivResultThumb)
                binding.ivResultThumb.setImageResource(R.drawable.ic_channel_placeholder)
            }

            binding.root.setOnClickListener {
                val pos = bindingAdapterPosition
                if (pos != RecyclerView.NO_POSITION) {
                    onClick(getItem(pos), pos)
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
        val binding = ItemSearchResultBinding.inflate(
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
