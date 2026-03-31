import { useState, useCallback } from 'react'
import { useExamStore } from '../store/examStore'
import { useTTS } from '../hooks/useTTS'

export default function FloatingButtons({ onRecord, onStop, onRepeat, onHelp }) {
  const [tapCount, setTapCount] = useState({})
  const voiceState = useExamStore(s => s.voiceState)
  const isRecording = useExamStore(s => s.isRecording)
  const language = useExamStore(s => s.language)
  const { speak } = useTTS()

  const handleTap = useCallback((id, action, announcement) => {
    const count = (tapCount[id] || 0) + 1
    setTapCount(prev => ({ ...prev, [id]: count }))

    if (count === 1) {
      // First tap — announce
      speak(announcement)
      // Reset after 3 seconds
      setTimeout(() => setTapCount(prev => ({ ...prev, [id]: 0 })), 3000)
    } else {
      // Second tap — do action
      setTapCount(prev => ({ ...prev, [id]: 0 }))
      action()
    }
  }, [tapCount, speak])

  const buttons = [
    {
      id: 'record',
      label: isRecording ? '⏹' : '🎙',
      announcement: isRecording
        ? (language === 'ta' ? 'நிறுத்து பொத்தான். பதிவை நிறுத்த மீண்டும் தட்டவும்.' : 'Stop button. Tap again to stop recording.')
        : (language === 'ta' ? 'பதிவு பொத்தான். உங்கள் பதிலை பதிவு செய்ய மீண்டும் தட்டவும்.' : 'Record button. Tap again to start recording your answer.'),
      action: isRecording ? onStop : onRecord,
      active: isRecording,
      activeClass: 'bg-red-500 animate-pulse',
      defaultClass: 'bg-blue-600',
      ariaLabel: 'Record or stop your answer'
    },
    {
      id: 'repeat',
      label: '🔁',
      announcement: language === 'ta'
        ? 'மீண்டும் கேட்கும் பொத்தான். தற்போதைய கேள்வியை மீண்டும் கேட்க மீண்டும் தட்டவும்.'
        : 'Repeat button. Tap again to hear the current question again.',
      action: onRepeat,
      activeClass: 'bg-gray-500',
      defaultClass: 'bg-gray-600',
      ariaLabel: 'Repeat current question'
    },
    {
      id: 'help',
      label: '❓',
      announcement: language === 'ta' ? 'உதவி' : 'Help',
      action: onHelp,
      activeClass: 'bg-yellow-500',
      defaultClass: 'bg-yellow-600',
      ariaLabel: 'Help and available commands'
    }
  ]

  return (
    <div
      role="toolbar"
      aria-label="Exam controls"
      className="fixed bottom-6 left-1/2 -translate-x-1/2 flex gap-4 z-50"
    >
      {buttons.map(btn => (
        <button
          key={btn.id}
          aria-label={btn.ariaLabel}
          aria-pressed={btn.active || false}
          onClick={() => handleTap(btn.id, btn.action, btn.announcement)}
          className={`w-16 h-16 rounded-full text-white text-2xl shadow-lg
            flex items-center justify-center
            focus:outline-none focus:ring-4 focus:ring-offset-2 focus:ring-blue-400
            active:scale-95 transition-transform
            ${btn.active ? btn.activeClass : btn.defaultClass}`}
        >
          {btn.label}
        </button>
      ))}
    </div>
  )
}