package com.smarterspro.androidtv.ui.adapters

import android.view.LayoutInflater
import android.view.ViewGroup
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import com.smarterspro.androidtv.data.db.CategoryEntity
import com.smarterspro.androidtv.databinding.ItemCategoryBinding

class CategoryAdapter(
    private val onClick: (CategoryEntity) -> Unit
) : ListAdapter<CategoryEntity, CategoryAdapter.VH>(DIFF) {

    var selectedCategoryId: String = ""
        set(value) {
            if (field == value) return
            val oldId = field
            field = value
            val oldIdx = currentList.indexOfFirst { it.categoryId == oldId }
            val newIdx = currentList.indexOfFirst { it.categoryId == value }
            if (oldIdx >= 0) notifyItemChanged(oldIdx)
            if (newIdx >= 0) notifyItemChanged(newIdx)
        }

    inner class VH(private val binding: ItemCategoryBinding) :
        RecyclerView.ViewHolder(binding.root) {
        fun bind(item: CategoryEntity) {
            binding.tvCategoryName.text = item.categoryName
            binding.root.isSelected = item.categoryId == selectedCategoryId
            binding.root.setOnClickListener { onClick(item) }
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

    companion object {
        private val DIFF = object : DiffUtil.ItemCallback<CategoryEntity>() {
            override fun areItemsTheSame(a: CategoryEntity, b: CategoryEntity): Boolean =
                a.categoryId == b.categoryId && a.mediaType == b.mediaType

            override fun areContentsTheSame(a: CategoryEntity, b: CategoryEntity): Boolean =
                a == b
        }
    }
}
