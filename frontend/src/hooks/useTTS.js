import { useCallback, useEffect, useRef } from 'react'
import { useExamStore } from '../store/examStore'

export function useTTS() {
  const { voiceSpeed, language, logMessage } = useExamStore()
  const synthRef = useRef(window.speechSynthesis)
  const voicesRef = useRef([])
  const audioRef = useRef(null)
  const audioUrlRef = useRef(null)
  const requestIdRef = useRef(0)

  useEffect(() => {
    const synth = synthRef.current
    const loadVoices = () => {
      voicesRef.current = synth.getVoices() || []
    }
    loadVoices()
    if (typeof synth.onvoiceschanged !== 'undefined') {
      synth.onvoiceschanged = loadVoices
    }
    return () => {
      if (typeof synth.onvoiceschanged !== 'undefined') {
        synth.onvoiceschanged = null
      }
    }
  }, [])

  const pickBestVoice = useCallback((targetLang) => {
    const voices = voicesRef.current.length > 0 ? voicesRef.current : synthRef.current.getVoices()
    if (!voices || voices.length === 0) return null

    const lowered = targetLang.toLowerCase()
    const baseLang = lowered.split('-')[0]

    const exact = voices.find(v => v.lang?.toLowerCase() === lowered)
    if (exact) return exact

    const prefix = voices.find(v => v.lang?.toLowerCase().startsWith(`${baseLang}-`))
    if (prefix) return prefix

    if (baseLang === 'ta') {
      const tamilName = voices.find(v => /tamil|tamizh|தமிழ/i.test(v.name || ''))
      if (tamilName) return tamilName
    }

    return voices.find(v => v.default) || voices[0]
  }, [])

  const cleanupAudio = useCallback(() => {
    if (audioRef.current) {
      try {
        audioRef.current.pause()
      } catch (e) {}
      audioRef.current = null
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = null
    }
  }, [])

  const speakWithBrowser = useCallback((text, onEnd = null) => {
    synthRef.current.cancel()
    cleanupAudio()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.rate = voiceSpeed
    const targetLang = language === 'ta' ? 'ta-IN' : 'en-US'
    utterance.lang = targetLang
    const selectedVoice = pickBestVoice(targetLang)
    if (selectedVoice) {
      utterance.voice = selectedVoice
      utterance.lang = selectedVoice.lang || targetLang
    }
    utterance.pitch = 1
    utterance.volume = 1

    logMessage('ARIA', text)

    utterance.onend = () => {
      if (onEnd) onEnd()
    }

    // Small delay so mic doesn't catch ARIA's voice
    setTimeout(() => {
      synthRef.current.speak(utterance)
    }, 300)
  }, [voiceSpeed, language, logMessage, pickBestVoice, cleanupAudio])

  const speakWithBackend = useCallback(async (text, onEnd = null) => {
    const reqId = ++requestIdRef.current
    synthRef.current.cancel()
    cleanupAudio()
    logMessage('ARIA', text)

    try {
      const res = await fetch('/api/tts-speak', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, language }),
      })

      if (!res.ok) {
        throw new Error(`TTS backend error ${res.status}`)
      }

      const blob = await res.blob()
      if (reqId !== requestIdRef.current) return

      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      audioUrlRef.current = url
      audioRef.current = audio

      audio.onended = () => {
        cleanupAudio()
        if (onEnd) onEnd()
      }

      audio.onerror = () => {
        cleanupAudio()
        speakWithBrowser(text, onEnd)
      }

      await audio.play()
    } catch (e) {
      speakWithBrowser(text, onEnd)
    }
  }, [cleanupAudio, language, logMessage, speakWithBrowser])

  const speak = useCallback((text, onEnd = null) => {
    if (language === 'ta') {
      speakWithBackend(text, onEnd)
      return
    }
    speakWithBrowser(text, onEnd)
  }, [language, speakWithBackend, speakWithBrowser])

  const stop = useCallback(() => {
    synthRef.current.cancel()
    cleanupAudio()
    requestIdRef.current += 1
  }, [cleanupAudio])

  return { speak, stop }
}