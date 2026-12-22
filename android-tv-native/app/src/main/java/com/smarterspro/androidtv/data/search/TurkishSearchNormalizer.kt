package com.smarterspro.androidtv.data.search

import java.text.Normalizer
import java.util.Locale

/**
 * Turkish-aware diacritic & case normalizer so searching with ASCII or Turkish characters
 * (e.g. c/ç/Ç, s/ş/Ş, g/ğ/Ğ, i/ı/İ/I, o/ö/Ö, u/ü/Ü) always finds matching channels, movies, series,
 * and categories without failing on accents, casing, or punctuation.
 */
object TurkishSearchNormalizer {

    private val DIACRITICS_REGEX = Regex("\\p{InCombiningDiacriticalMarks}+")
    private val NON_ALNUM_REGEX = Regex("[^a-z0-9\\s]+")
    private val MULTI_SPACE_REGEX = Regex("\\s+")

    fun normalize(input: String?): String {
        if (input.isNullOrBlank()) return ""
        val sb = StringBuilder(input.length)
        for (ch in input) {
            when (ch) {
                'Ç', 'ç' -> sb.append('c')
                'Ğ', 'ğ' -> sb.append('g')
                'İ', 'I', 'ı', 'i' -> sb.append('i')
                'Ö', 'ö' -> sb.append('o')
                'Ş', 'ş' -> sb.append('s')
                'Ü', 'ü' -> sb.append('u')
                else -> sb.append(ch)
            }
        }
        val decomposed = Normalizer.normalize(sb.toString(), Normalizer.Form.NFD)
        val ascii = DIACRITICS_REGEX.replace(decomposed, "")
            .lowercase(Locale.US)
        val cleaned = NON_ALNUM_REGEX.replace(ascii, " ")
        return MULTI_SPACE_REGEX.replace(cleaned, " ").trim()
    }

    /**
     * Converts a user search query into a flexible SQLite LIKE pattern:
     * e.g. "çukur 1" or "cukur 1" -> "%cukur%1%"
     */
    fun toLikePattern(query: String?): String {
        val norm = normalize(query)
        if (norm.isEmpty()) return "%"
        val tokens = norm.split(' ').filter { it.isNotEmpty() }
        if (tokens.isEmpty()) return "%"
        return "%" + tokens.joinToString("%") + "%"
    }

    /**
     * In-memory Turkish-insensitive contains match (supports multi-word queries in any order).
     */
    fun matches(candidate: String?, query: String?): Boolean {
        val qNorm = normalize(query)
        if (qNorm.isEmpty()) return true
        val cNorm = normalize(candidate)
        if (cNorm.isEmpty()) return false
        val tokens = qNorm.split(' ').filter { it.isNotEmpty() }
        return tokens.all { token -> cNorm.contains(token) }
    }
}
