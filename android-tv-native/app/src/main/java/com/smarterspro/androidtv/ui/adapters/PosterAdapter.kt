package com.smarterspro.androidtv.ui.adapters

import android.view.LayoutInflater
import android.view.View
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
    private val onLongClick: ((MediaItemEntity) -> Unit)? = null,
    private val onFocused: (Int) -> Unit
) : ListAdapter<MediaItemEntity, PosterAdapter.VH>(DIFF) {

    private var favoriteIds: Set<String> = emptySet()
    private var lockedIds: Set<String> = emptySet()

    fun setFavoriteIds(ids: Set<String>) {
        favoriteIds = ids
        notifyItemRangeChanged(0, itemCount, PAYLOAD_STATE)
    }

    fun updateSingleFavorite(streamId: String, isFav: Boolean) {
        val next = favoriteIds.toHashSet()
        if (isFav) next.add(streamId) else next.remove(streamId)
        favoriteIds = next
        val idx = currentList.indexOfFirst { it.streamId == streamId }
        if (idx >= 0) notifyItemChanged(idx, PAYLOAD_STATE)
    }

    fun setLockedIds(ids: Set<String>) {
        lockedIds = ids
        notifyItemRangeChanged(0, itemCount, PAYLOAD_STATE)
    }

    fun updateSingleLock(streamId: String, isLocked: Boolean) {
        val next = lockedIds.toHashSet()
        if (isLocked) next.add(streamId) else next.remove(streamId)
        lockedIds = next
        val idx = currentList.indexOfFirst { it.streamId == streamId }
        if (idx >= 0) notifyItemChanged(idx, PAYLOAD_STATE)
    }

    inner class VH(private val binding: ItemPosterBinding) :
        RecyclerView.ViewHolder(binding.root) {

        fun bindBadges(item: MediaItemEntity) {
            val isFav = favoriteIds.contains(item.streamId)
            val isLocked = lockedIds.contains(item.streamId)
            val badge = buildString {
                if (isLocked) append("🔒")
                if (isLocked && isFav) append(" ")
                if (isFav) append("★")
            }
            if (badge.isNotEmpty()) {
                binding.tvPosterBadges.text = badge
                binding.tvPosterBadges.visibility = View.VISIBLE
            } else {
                binding.tvPosterBadges.visibility = View.GONE
            }
        }

        fun bind(item: MediaItemEntity) {
            binding.tvPosterTitle.text = item.name
            val metaParts = ArrayList<String>(2)
            if (item.releaseYear.isNotBlank()) metaParts.add(item.releaseYear)
            if (item.rating.isNotBlank() && item.rating != "0") metaParts.add("★ ${item.rating}")
            binding.tvPosterMeta.text = metaParts.joinToString("  •  ")
            bindBadges(item)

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

            binding.root.setOnLongClickListener {
                val pos = bindingAdapterPosition
                if (pos != RecyclerView.NO_POSITION && onLongClick != null) {
                    onLongClick.invoke(getItem(pos))
                    true
                } else {
                    false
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

    override fun onBindViewHolder(holder: VH, position: Int, payloads: MutableList<Any>) {
        if (payloads.contains(PAYLOAD_STATE)) {
            holder.bindBadges(getItem(position))
        } else {
            super.onBindViewHolder(holder, position, payloads)
        }
    }

    companion object {
        private const val PAYLOAD_STATE = "state"

        private val DIFF = object : DiffUtil.ItemCallback<MediaItemEntity>() {
            override fun areItemsTheSame(a: MediaItemEntity, b: MediaItemEntity): Boolean =
                a.streamId == b.streamId && a.mediaType == b.mediaType

            override fun areContentsTheSame(a: MediaItemEntity, b: MediaItemEntity): Boolean =
                a == b
        }
    }
}
