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
import com.smarterspro.androidtv.databinding.ItemChannelBinding

class ChannelAdapter(
    private val onClick: (MediaItemEntity, Int) -> Unit,
    private val onLongClick: (MediaItemEntity, Int) -> Unit,
    private val onFocused: (MediaItemEntity, Int) -> Unit
) : ListAdapter<MediaItemEntity, ChannelAdapter.VH>(DIFF) {

    var playingStreamId: String = ""
        set(value) {
            if (field == value) return
            val oldId = field
            field = value
            val oldIdx = currentList.indexOfFirst { it.streamId == oldId }
            val newIdx = currentList.indexOfFirst { it.streamId == value }
            if (oldIdx >= 0) notifyItemChanged(oldIdx, PAYLOAD_STATE)
            if (newIdx >= 0) notifyItemChanged(newIdx, PAYLOAD_STATE)
        }

    private var favoriteIds: Set<String> = emptySet()
    private var lockedIds: Set<String> = emptySet()

    fun setFavoriteIds(ids: Set<String>) {
        favoriteIds = ids
        notifyItemRangeChanged(0, itemCount, PAYLOAD_STATE)
    }

    fun updateSingleFavorite(streamId: String, isFav: Boolean) {
        val mutable = favoriteIds.toHashSet()
        if (isFav) mutable.add(streamId) else mutable.remove(streamId)
        favoriteIds = mutable
        val idx = currentList.indexOfFirst { it.streamId == streamId }
        if (idx >= 0) notifyItemChanged(idx, PAYLOAD_STATE)
    }

    fun setLockedIds(ids: Set<String>) {
        lockedIds = ids
        notifyItemRangeChanged(0, itemCount, PAYLOAD_STATE)
    }

    fun updateSingleLock(streamId: String, isLocked: Boolean) {
        val mutable = lockedIds.toHashSet()
        if (isLocked) mutable.add(streamId) else mutable.remove(streamId)
        lockedIds = mutable
        val idx = currentList.indexOfFirst { it.streamId == streamId }
        if (idx >= 0) notifyItemChanged(idx, PAYLOAD_STATE)
    }

    inner class VH(private val binding: ItemChannelBinding) :
        RecyclerView.ViewHolder(binding.root) {

        fun bindState(item: MediaItemEntity) {
            val isPlaying = item.streamId == playingStreamId
            binding.tvChannelSub.text = if (isPlaying) "● Oynatılıyor" else "CANLI"
            binding.root.isSelected = isPlaying
            binding.tvLockIcon.visibility =
                if (lockedIds.contains(item.streamId)) View.VISIBLE else View.GONE
            binding.tvFavStar.visibility =
                if (favoriteIds.contains(item.streamId)) View.VISIBLE else View.GONE
        }

        fun bind(item: MediaItemEntity) {
            binding.tvChannelNum.text = item.num.toString()
            binding.tvChannelName.text = item.name
            bindState(item)

            if (item.logoUrl.isNotBlank()) {
                Glide.with(binding.ivChannelLogo)
                    .load(item.logoUrl)
                    .placeholder(R.drawable.ic_channel_placeholder)
                    .error(R.drawable.ic_channel_placeholder)
                    .diskCacheStrategy(DiskCacheStrategy.AUTOMATIC)
                    .override(72, 72)
                    .dontAnimate()
                    .into(binding.ivChannelLogo)
            } else {
                Glide.with(binding.ivChannelLogo).clear(binding.ivChannelLogo)
                binding.ivChannelLogo.setImageResource(R.drawable.ic_channel_placeholder)
            }

            binding.root.setOnClickListener {
                val pos = bindingAdapterPosition
                if (pos != RecyclerView.NO_POSITION) {
                    onClick(getItem(pos), pos)
                }
            }

            binding.root.setOnLongClickListener {
                val pos = bindingAdapterPosition
                if (pos != RecyclerView.NO_POSITION) {
                    onLongClick(getItem(pos), pos)
                    true
                } else {
                    false
                }
            }

            // 0ms debounce focus callback: immediately triggers background EPG lookup & pagination prefetch
            binding.root.setOnFocusChangeListener { _, hasFocus ->
                if (hasFocus) {
                    val pos = bindingAdapterPosition
                    if (pos != RecyclerView.NO_POSITION) {
                        onFocused(getItem(pos), pos)
                    }
                }
            }
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val binding = ItemChannelBinding.inflate(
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
            holder.bindState(getItem(position))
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
