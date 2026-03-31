import { create } from 'zustand'

export const useExamStore = create((set, get) => ({
  // Setup
  candidateName: '',
  examName: '',
  language: 'en',
  voiceSpeed: 1,

  // Question paper
  questions: [],
  instructions: [],
  sections: [],
  examDuration: 0, // seconds
  totalQuestions: 0,

  // Session state
  sessionStarted: false,
  currentQuestionIndex: 0,
  answers: {}, // { questionId: { text, subParts: {} } }
  skipped: [],

  // Voice state machine
  // IDLE | AI_SPEAKING | WAITING_FOR_INPUT | USER_SPEAKING | PROCESSING
  voiceState: 'IDLE',
  isRecording: false,
  isPaused: false,

  // Timer
  timeRemaining: 0,
  timeElapsed: 0,

  // Transcript log
  ariaLog: [], // { speaker: 'ARIA'|'CAND', text, timestamp }

  // Actions
  setSetup: (data) => set(data),

  setQuestions: (questions, duration, meta = {}) => set({
    questions,
    instructions: Array.isArray(meta.instructions) ? meta.instructions : [],
    sections: Array.isArray(meta.sections) ? meta.sections : [],
    examDuration: duration,
    timeRemaining: duration,
    timeElapsed: 0,
    totalQuestions: questions.length,
    currentQuestionIndex: 0,
    skipped: [],
    ariaLog: [],
    sessionStarted: false,
    voiceState: 'IDLE',
    isRecording: false,
    isPaused: false,
    answers: Object.fromEntries(questions.map(q => [q.id, { text: '', subParts: {} }]))
  }),

  startSession: () => set({ sessionStarted: true, voiceState: 'AI_SPEAKING' }),

  setVoiceState: (voiceState) => set({ voiceState }),

  setCurrentQuestion: (index) => set({ currentQuestionIndex: index }),

  saveAnswer: (questionId, text) => set(state => ({
    answers: {
      ...state.answers,
      [questionId]: { ...state.answers[questionId], text }
    }
  })),

  appendAnswer: (questionId, newText) => set(state => {
    const existing = state.answers[questionId]?.text || ''
    const merged = (existing + ' ' + newText).trim()
    return {
      answers: {
        ...state.answers,
        [questionId]: {
          ...state.answers[questionId],
          text: merged
        }
      }
    }
  }),

  skipQuestion: (questionId) => set(state => ({
    skipped: [...state.skipped, questionId]
  })),

  setRecording: (isRecording) => set({ isRecording }),

  setPaused: (isPaused) => set({ isPaused }),

  tickTimer: () => set(state => ({
    timeRemaining: Math.max(0, state.timeRemaining - 1),
    timeElapsed: state.timeElapsed + 1
  })),

  logMessage: (speaker, text) => set(state => ({
    ariaLog: [...state.ariaLog, { speaker, text, timestamp: new Date().toISOString() }]
  })),

  getCurrentQuestion: () => {
    const { questions, currentQuestionIndex } = get()
    return questions[currentQuestionIndex] || null
  },

  getAnsweredCount: () => {
    const { answers } = get()
    return Object.values(answers).filter(a => a.text.trim().length > 0).length
  }
}))