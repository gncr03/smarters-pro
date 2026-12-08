package com.smarterspro.androidtv.ui.adapters

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import com.smarterspro.androidtv.data.db.SeriesEpisodeModel
import com.smarterspro.androidtv.databinding.ItemEpisodeBinding

class EpisodeAdapter(
    private val onClick: (SeriesEpisodeModel) -> Unit
) : ListAdapter<SeriesEpisodeModel, EpisodeAdapter.VH>(DIFF) {

    inner class VH(private val binding: ItemEpisodeBinding) :
        RecyclerView.ViewHolder(binding.root) {
        fun bind(item: SeriesEpisodeModel) {
            binding.tvEpisodeCode.text = "S${item.seasonNum} B${item.episodeNum}"
            binding.tvEpisodeTitle.text = item.title
            binding.tvEpisodeDuration.text = item.duration
            binding.root.setOnClickListener { onClick(item) }
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val binding = ItemEpisodeBinding.inflate(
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
        private val DIFF = object : DiffUtil.ItemCallback<SeriesEpisodeModel>() {
            override fun areItemsTheSame(a: SeriesEpisodeModel, b: SeriesEpisodeModel): Boolean =
                a.id == b.id

            override fun areContentsTheSame(a: SeriesEpisodeModel, b: SeriesEpisodeModel): Boolean =
                a == b
        }
    }
}
