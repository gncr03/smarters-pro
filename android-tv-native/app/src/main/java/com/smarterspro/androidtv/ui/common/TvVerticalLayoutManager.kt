package com.smarterspro.androidtv.ui.common

import android.content.Context
import android.view.View
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView

/**
 * Android TV D-Pad safe vertical LinearLayoutManager:
 * - Pre-layouts extra items above and below the viewport so DPAD_DOWN / DPAD_UP always finds
 *   the adjacent item immediately without RecyclerView falling back to cross-pane FocusFinder.
 * - Traps DPAD_DOWN at the bottom of the list (and DPAD_UP while pos > 0) so focus NEVER escapes
 *   sideways from Channels into Categories.
 */
class TvVerticalLayoutManager(context: Context) : LinearLayoutManager(context, VERTICAL, false) {

    override fun calculateExtraLayoutSpace(state: RecyclerView.State, extraLayoutSpace: IntArray) {
        val extra = 260
        extraLayoutSpace[0] = extra
        extraLayoutSpace[1] = extra
    }

    override fun onInterceptFocusSearch(focused: View, direction: Int): View? {
        if (direction != View.FOCUS_DOWN && direction != View.FOCUS_UP) {
            return super.onInterceptFocusSearch(focused, direction)
        }

        val itemView = findContainingItemView(focused)
            ?: return super.onInterceptFocusSearch(focused, direction)
        val pos = getPosition(itemView)
        if (pos == RecyclerView.NO_POSITION) {
            return super.onInterceptFocusSearch(focused, direction)
        }

        return if (direction == View.FOCUS_DOWN) {
            if (pos >= itemCount - 1) {
                // Already at the bottom of this list: stay focused here instead of jumping sideways
                focused
            } else {
                val nextView = findViewByPosition(pos + 1)
                if (nextView != null) {
                    nextView
                } else {
                    // Let LinearLayoutManager.onFocusSearchFailed bind & return pos + 1
                    null
                }
            }
        } else {
            if (pos == 0) {
                // At index 0: allow DPAD_UP to reach the top navigation bar
                super.onInterceptFocusSearch(focused, direction)
            } else {
                val prevView = findViewByPosition(pos - 1)
                if (prevView != null) {
                    prevView
                } else {
                    null
                }
            }
        }
    }

    override fun onFocusSearchFailed(
        focused: View,
        focusDirection: Int,
        recycler: RecyclerView.Recycler,
        state: RecyclerView.State
    ): View? {
        val next = super.onFocusSearchFailed(focused, focusDirection, recycler, state)
        if (next != null) return next

        if (focusDirection == View.FOCUS_DOWN) {
            return focused
        }
        if (focusDirection == View.FOCUS_UP) {
            val itemView = findContainingItemView(focused)
            val pos = if (itemView != null) getPosition(itemView) else RecyclerView.NO_POSITION
            if (pos > 0) return focused
        }
        return null
    }
}
