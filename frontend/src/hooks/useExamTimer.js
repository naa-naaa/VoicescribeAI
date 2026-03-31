import { useEffect, useRef, useCallback } from 'react'
import { useExamStore } from '../store/examStore'

export function useExamTimer(onTimeUp, onReminder) {
  const { examDuration, sessionStarted, isPaused, tickTimer } = useExamStore()
  const intervalRef = useRef(null)
  const remindersFired = useRef(new Set())
  const prevRemainingRef = useRef(null)
  const timeUpFiredRef = useRef(false)

  const getReminderTimes = useCallback((total) => {
    const reminders = []
    // Hourly
    for (let t = 3600; t < total; t += 3600) {
      reminders.push({ at: total - t, label: `${Math.round(t / 3600)} hour(s) passed` })
    }
    // End warnings
    ;[30 * 60, 10 * 60, 5 * 60, 60].forEach(secs => {
      if (secs < total) {
        const mins = Math.round(secs / 60)
        reminders.push({ at: secs, label: `${mins} ${mins === 1 ? 'minute' : 'minutes'} remaining` })
      }
    })
    return reminders
  }, [])

  useEffect(() => {
    if (sessionStarted) {
      remindersFired.current = new Set()
      prevRemainingRef.current = examDuration
      timeUpFiredRef.current = false
    }
  }, [sessionStarted, examDuration])

  useEffect(() => {
    if (!sessionStarted || isPaused) {
      clearInterval(intervalRef.current)
      return
    }

    intervalRef.current = setInterval(() => {
      tickTimer()
      const current = useExamStore.getState().timeRemaining
      const prev = prevRemainingRef.current ?? current + 1
      prevRemainingRef.current = current

      if (current <= 0 && !timeUpFiredRef.current) {
        timeUpFiredRef.current = true
        clearInterval(intervalRef.current)
        onTimeUp()
        return
      }

      const reminders = getReminderTimes(examDuration)
      reminders.forEach(r => {
        // Fire once when crossing threshold from above to below/equal.
        if (prev > r.at && current <= r.at && !remindersFired.current.has(r.at)) {
          remindersFired.current.add(r.at)
          onReminder(r.label)
        }
      })
    }, 1000)

    return () => clearInterval(intervalRef.current)
  }, [sessionStarted, isPaused, tickTimer, examDuration, onTimeUp, onReminder, getReminderTimes])
}