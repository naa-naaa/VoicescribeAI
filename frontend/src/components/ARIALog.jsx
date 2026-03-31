import { useExamStore } from '../store/examStore'
import { useEffect, useRef } from 'react'

export default function ARIALog() {
  const ariaLog = useExamStore(s => s.ariaLog)
  const bottomRef = useRef(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [ariaLog])

  return (
    <div className="h-48 overflow-y-auto bg-gray-50 border border-gray-200 rounded-lg p-3 text-sm">
      {ariaLog.map((entry, i) => (
        <div key={i} className={`mb-2 ${entry.speaker === 'ARIA' ? 'text-blue-700' : 'text-green-700'}`}>
          <span className="font-bold">{entry.speaker}: </span>
          <span>{entry.text}</span>
        </div>
      ))}
      <div ref={bottomRef} />
    </div>
  )
}