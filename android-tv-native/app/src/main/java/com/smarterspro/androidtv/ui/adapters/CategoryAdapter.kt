package com.smarterspro.androidtv.ui.adapters

import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.databinding.ItemCategoryBinding

class CategoryAdapter(
    private val onClick: (CategoryEntity) -> Unit,
    private val onLongClick: ((CategoryEntity) -> Unit)? = null
) : ListAdapter<CategoryEntity, CategoryAdapter.VH>(DIFF) {

    var selectedCategoryId: String = ""
        set(value) {
            if (field == value) return
            val oldId = field
            field = value
            val oldIdx = currentList.indexOfFirst { it.categoryId == oldId }
            val newIdx = currentList.indexOfFirst { it.categoryId == value }
            if (oldIdx >= 0) notifyItemChanged(oldIdx, PAYLOAD_STATE)
            if (newIdx >= 0) notifyItemChanged(newIdx, PAYLOAD_STATE)
        }

    private var lockedCategoryIds: Set<String> = emptySet()

    fun setLockedCategoryIds(ids: Set<String>) {
        lockedCategoryIds = ids
        notifyItemRangeChanged(0, itemCount, PAYLOAD_STATE)
    }

    fun updateSingleLock(categoryId: String, isLocked: Boolean) {
        val next = lockedCategoryIds.toHashSet()
        if (isLocked) next.add(categoryId) else next.remove(categoryId)
        lockedCategoryIds = next
        val idx = currentList.indexOfFirst { it.categoryId == categoryId }
        if (idx >= 0) notifyItemChanged(idx, PAYLOAD_STATE)
    }

    inner class VH(private val binding: ItemCategoryBinding) :
        RecyclerView.ViewHolder(binding.root) {

        fun bindState(item: CategoryEntity) {
            binding.root.isSelected = item.categoryId == selectedCategoryId
            binding.tvCategoryLock.visibility =
                if (lockedCategoryIds.contains(item.categoryId)) View.VISIBLE else View.GONE
        }

        fun bind(item: CategoryEntity) {
            binding.tvCategoryName.text = item.categoryName
            bindState(item)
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
        }
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): VH {
        val binding = ItemCategoryBinding.inflate(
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

        private val DIFF = object : DiffUtil.ItemCallback<CategoryEntity>() {
            override fun areItemsTheSame(a: CategoryEntity, b: CategoryEntity): Boolean =
                a.categoryId == b.categoryId && a.mediaType == b.mediaType

            override fun areContentsTheSame(a: CategoryEntity, b: CategoryEntity): Boolean =
                a == b
        }
    }
}
