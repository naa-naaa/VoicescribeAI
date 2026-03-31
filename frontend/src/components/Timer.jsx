import { useExamStore } from '../store/examStore'

export default function Timer() {
  const timeRemaining = useExamStore(s => s.timeRemaining)
  
  const hrs = Math.floor(timeRemaining / 3600)
  const mins = Math.floor((timeRemaining % 3600) / 60)
  const secs = timeRemaining % 60

  const format = (n) => String(n).padStart(2, '0')
  
  const isWarning = timeRemaining <= 30 * 60
  const isDanger = timeRemaining <= 5 * 60

  return (
    <div className={`text-center font-mono text-2xl font-bold px-4 py-2 rounded-lg
      ${isDanger ? 'bg-red-100 text-red-700' : 
        isWarning ? 'bg-yellow-100 text-yellow-700' : 
        'bg-gray-100 text-gray-700'}`}>
      {format(hrs)}:{format(mins)}:{format(secs)}
    </div>
  )
}