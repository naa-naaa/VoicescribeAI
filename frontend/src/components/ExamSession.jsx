import { useEffect, useRef, useCallback, useState } from 'react'
import { useExamStore } from '../store/examStore'
import { useTTS } from '../hooks/useTTS'
import { useExamTimer } from '../hooks/useExamTimer'
import FloatingButtons from './FloatingButtons'
import ARIALog from './ARIALog'
import Timer from './Timer'

// ── Voice state machine ──────────────────────────────────────────────────────
// IDLE → AI_SPEAKING → WAITING_FOR_INPUT → USER_SPEAKING → PROCESSING → back

const MENU = {
  standard: [
    { key: '1', label: 'Repeat the question' },
    { key: '2', label: 'Start my answer' },
    { key: '3', label: 'Go to a specific question' },
    { key: '4', label: 'Skip and go to next question' },
    { key: '5', label: 'How much time is left' },
    { key: '6', label: 'End the exam and submit' },
  ],
  post_answer: [
    { key: '1', label: 'Add more to this answer' },
    { key: '2', label: 'Hear my full answer read back' },
    { key: '3', label: 'Go to next question' },
    { key: '4', label: 'Go to a specific question' },
    { key: '5', label: 'Time remaining' },
  ],
  figure: [
    { key: '1', label: 'Hear the diagram description' },
    { key: '2', label: 'Skip description and answer directly' },
  ],
  draw: [
    { key: '1', label: 'Start verbal description' },
    { key: '2', label: 'Skip this question' },
    { key: '3', label: 'Go to a different question' },
  ],
  end_confirm: [
    { key: '1', label: 'Submit now' },
    { key: '2', label: 'Go back and continue' },
  ],
  error: [
    { key: '1', label: 'Try again' },
    { key: '2', label: 'Move on and return later' },
  ]
}

export default function ExamSession({ onComplete }) {
  const store = useExamStore()
  const { speak, stop } = useTTS()

  const [activeMenu, setActiveMenu] = useState('standard')
  const [awaitingGoto, setAwaitingGoto] = useState(false)
  const [figureDesc, setFigureDesc] = useState('')
  const [currentAnswerBuffer, setCurrentAnswerBuffer] = useState('')
  const [liveTranscript, setLiveTranscript] = useState('')
  const [exportFormat, setExportFormat] = useState('txt')
  const [errorRetries, setErrorRetries] = useState(0)
  const [submitted, setSubmitted] = useState(false)

  const recognitionRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const audioChunksRef = useRef([])
  const isRecordingRef = useRef(false)
  const lastSentenceRef = useRef('')
  const silenceTimerRef = useRef(null)
  const flushTimerRef = useRef(null)
  const commandSilenceRef = useRef(null)
  const isCommandListeningRef = useRef(false)
  const lastSectionRef = useRef('')
  const timeUpHandledRef = useRef(false)
  const sentChunksRef = useRef(new Set())  // Track chunks sent to Whisper to prevent re-sends
  const lastChunkCheckTimeRef = useRef(0)  // Track when chunk was last checked
  const recognitionActiveRef = useRef(false)  // Track if recognition is actively listening

  const currentQ = store.getCurrentQuestion()
  const language = store.language

  // ── Helpers ────────────────────────────────────────────────────────────────

  const formatTime = (secs) => {
    const h = Math.floor(secs / 3600)
    const m = Math.floor((secs % 3600) / 60)
    if (language === 'ta') {
      if (h > 0) return `${h} மணி ${m} நிமிடம்`
      return `${m} நிமிடம்`
    }
    if (h > 0) return `${h} hour${h > 1 ? 's' : ''} and ${m} minutes`
    return `${m} minutes`
  }

  const normalizeForCompare = (value) => {
    return (value || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/[.,!?;:]/g, '')
      .trim()
  }

  const appendAnswerIfNew = useCallback((questionId, text) => {
    const phrase = (text || '').trim()
    if (!phrase || phrase.length < 2) return

    // Create a chunk signature to track if we've already processed this exact text
    const chunkSig = normalizeForCompare(phrase)
    if (sentChunksRef.current.has(chunkSig)) {
      return  // Already sent this exact chunk - don't repeat
    }

    const existing = store.answers[questionId]?.text || ''
    const normExisting = normalizeForCompare(existing)
    const normPhrase = normalizeForCompare(phrase)
    if (!normPhrase) return

    // Check similarity: if >70% of new words are already in existing answer, skip (likely repetition from pause)
    if (normExisting.length > 0 && normPhrase.length > 0) {
      const existingWords = normExisting.split(/\\s+/)
      const phraseWords = normPhrase.split(/\\s+/)
      if (phraseWords.length > 0) {
        const matchedWords = phraseWords.filter(w => normExisting.includes(w)).length
        if (matchedWords / phraseWords.length > 0.7) {
          return  // Too similar - likely paused/repeated speech
        }
      }
    }

    if (!normExisting.includes(normPhrase)) {
      store.appendAnswer(questionId, phrase)
      setCurrentAnswerBuffer(prev => `${prev} ${phrase}`.trim())
      sentChunksRef.current.add(chunkSig)  // Mark this chunk as sent
    }
  }, [store])

  const isLikelyAnswerUtterance = (value) => {
    const t = (value || '').trim().toLowerCase()
    if (!t) return false

    // Single-digit or very short utterances are usually menu commands.
    if (/^\d$/.test(t) || t.length < 4) return false

    const commandHints = /\b(aria|pause|resume|time|repeat|skip|next|end|submit|start|record|goto|go to|specific|question)\b|மீண்டும்|நேரம்|தவிர்|அடுத்து|சமர்ப்பி|முடி|கேள்வி எண்ணை|தொடங்கு/
    if (commandHints.test(t)) return false

    // Two or more words usually indicates natural answer speech.
    return t.split(/\s+/).length >= 2
  }

  const buildMenuAnnouncement = (menuKey) => {
    if (language === 'ta') {
      const menus = {
        standard: 'என்ன செய்ய வேண்டும்? சொல்லுங்கள் 1 கேள்வியை மீண்டும் கேட்க. 2 ஆ எனது பதிலைத் தொடங்க. 3 ஆ ஒரு குறிப்பிட்ட கேள்விக்குச் செல்ல. 4 ஆ தவிர்த்து அடுத்த கேள்விக்கு செல்ல. 5 ஆ தரிக்கும் நேரத்தை அறிய. 6 ஆ தேர்வை முடித்துச் சமர்ப்பிக்க. நீங்கள் மீண்டும், பதில், தவிர், நேரம் அல்லது முடி போன்ற முக்கிய வார்த்தைகளையும் சொல்லலாம்.',
        post_answer: 'என்ன செய்ய வேண்டும்? சொல்லுங்கள் 1 ஆ இந்த பதிலுக்கு மேலும் சேர்க்க. 2 ஆ எனது முழு பதிலைக் கேட்க. 3 ஆ அடுத்த கேள்விக்குச் செல்ல. 4 ஆ ஒரு குறிப்பிட்ட கேள்விக்குச் செல்ல. 5 ஆ தரிக்கும் நேரத்தை அறிய.',
        figure: 'சொல்லுங்கள் 1 ஆ வரிப்படத்தின் விளக்கத்தைக் கேட்க. 2 ஆ விளக்கத்தைத் தவிர்த்து நேரடியாக பதில் சொல்ல.',
        draw: 'சொல்லுங்கள் 1 ஆ வாய்மொழி விளக்கத்தைத் தொடங்க. 2 ஆ இந்த கேள்வியைத் தவிர்க்க. 3 ஆ வேறு கேள்விக்குச் செல்ல.',
        end_confirm: 'சொல்லுங்கள் 1 ஆ இப்போது சமர்ப்பிக்க. 2 ஆ பின்னால் செல்லி தொடரவும்.',
        error: 'சொல்லுங்கள் 1 ஆ மீண்டும் முயற்சி செய்க. 2 ஆ முன்னேறி பின்பு திரும்பவும்.'
      }
      return menus[menuKey] || menus.standard
    }
    const items = MENU[menuKey]
    if (!items) return ''
    return 'What would you like to do? ' +
      items.map(i => `Say ${i.key} for ${i.label}`).join('. ') +
      '. You can also say keywords like repeat, start answer, skip, time, or end exam.'
  }

  const normalizeCommandText = (value) => {
    let cmd = value.toLowerCase().trim()
    const replacements = [
      [/\bone\b/g, '1'],
      [/\bwon\b/g, '1'],
      [/\btwo\b/g, '2'],
      [/\bto\b/g, '2'],
      [/\btoo\b/g, '2'],
      [/\btu\b/g, '2'],
      [/\bthree\b/g, '3'],
      [/\bfree\b/g, '3'],
      [/\bfour\b/g, '4'],
      [/\bfor\b/g, '4'],
      [/\bfive\b/g, '5'],
      [/\bsix\b/g, '6'],
      [/\bsex\b/g, '6'],
      [/\bsicks\b/g, '6'],
      [/\bஒன்று\b/g, '1'],
      [/\bஒரு\b/g, '1'],
      [/\bஇரண்டு\b/g, '2'],
      [/\bமூன்று\b/g, '3'],
      [/\bநான்கு\b/g, '4'],
      [/\bஐந்து\b/g, '5'],
      [/\bஆறு\b/g, '6'],
    ]
    replacements.forEach(([pattern, digit]) => {
      cmd = cmd.replace(pattern, digit)
    })
    return cmd.replace(/\s+/g, ' ').trim()
  }

  const normalizeWakeText = (value) => {
    return value
      .toLowerCase()
      .replace(/\b(area|ariya|arya|ariah|are you)\b/g, 'aria')
      .replace(/அரியா|ஆரியா|ஏரியா|அரியாா/g, 'aria')
      .replace(/\s+/g, ' ')
      .trim()
  }

  const containsWakeWord = (value) => {
    return /\baria\b/i.test(normalizeWakeText(value))
  }

  const translateToLang = (engText) => {
    if (language !== 'ta') return engText
    const map = {
      'I am still listening.': 'நான் இன்னும் கேட்டுக் கொண்டிருக்கிறேன்.',
      'I did not catch that. Please try again.': 'நான் அதைப் பிடிக்கவில்லை. மீண்டும் முயற்சி செய்யவும்.',
      'I did not understand.': 'நான் புரிந்துக்கொள்ளவில்லை.',
      'Which question would you like to go to? Say the question number.': 'நீங்கள் எந்த கேள்விக்குச் செல்ல விரும்புகிறீர்கள்? கேள்வி எண்ணைச் சொல்லுங்கள்.',
      'Please say a question number.': 'கேள்வி எண்ணைச் சொல்லுங்கள்.',
      'Question': 'கேள்வி',
      'not found. Which question would you like?': 'கிடைக்கவில்லை. நீங்கள் எந்த கேள்வி வேண்டும்?',
      'Moving to Question': 'கேள்விக்குச் செல்கிறேன்',
      'You have reached the last question.': 'நீங்கள் கடைசி கேள்விக்கு வந்துவிட்டீர்கள்.',
      'You have': 'உங்களுக்கு உள்ளது',
      'remaining.': 'நேரம் மீதமுள்ளது.',
      'Skipping Question': 'கேள்வியைத் தவிர்கிறேன்',
      'Starting your answer for Question': 'கேள்விக்கான உங்கள் பதிலைத் தொடங்குகிறேன்',
      'Speak clearly. I am listening.': 'தெளிவாகப் பேசவும். நான் கேட்டுக் கொண்டிருக்கிறேன்.',
      'Microphone access denied.': 'மைக்ரோஃபோன் அணுகல் மறுக்கப்பட்டது.',
      'Your answer for Question': 'கேள்விக்கான உங்கள் பதிலைப் பதிவுசெய்துவிட்டேன்',
      'has been recorded.': 'பதிவுசெய்யப்பட்டுள்ளது.',
      'Recorded:': 'பதிவுசெய்யப்பட்ட:',
      'Continue speaking, or say ARIA DONE to finish.': 'பேசிக் கொண்டிருங்கள் அல்லது ARIA DONE சொல்லவும் முடிக்க.',
      'Answer saved.': 'பதிலைச் சேமித்துவிட்டேன்.',
      'Answer cleared.': 'பதிலை அழித்துவிட்டேன்.',
      'Say ARIA RESUME to start again.': 'மீண்டும் தொடங்க ARIA RESUME சொல்லுங்கள்.',
      'ARIA is listening.': 'ARIA கேட்டுக் கொண்டிருக்கிறது.',
      'Say STOP, PAUSE, RESUME, TIME, RESTART, SAVE, or DONE.': 'STOP, PAUSE, RESUME, TIME, RESTART, SAVE அல்லது DONE சொல்லுங்கள்.',
      'Recording paused.': 'பதிவு நிறுத்தப்பட்டுள்ளது.',
      'Resuming.': 'தொடரப்படுகிறது.',
      'Time is up. Saving your answers now.': 'நேரம் முடிந்துவிட்டது. உங்கள் பதிலை இப்போது சேமிக்கிறேன்.',
      'Now entering': 'இப்போது நுழைகிறேன்',
      'This question has': 'இந்த கேள்விக்கு உள்ளது',
      'parts.': 'பாகங்கள்.',
      'Part': 'பாகம்',
      'this question asks you to draw a diagram.': 'இந்த கேள்வி வரிப்படத்தை வரைய வேண்டும் என்று கேட்கிறது.',
      'This question contains a diagram.': 'இந்த கேள்வியில் ஒரு வரிப்படம் உள்ளது.',
      'Repeating the question.': 'கேள்வியை மீண்டும் கேட்கிறேன்.',
      'Navigating to Question': 'கேள்விக்கு செல்கிறேன்',
      'Understood. Moving forward.': 'புரிந்துக்கொண்டேன். முன்னேறுகிறேன்.',
    }
    return map[engText] || engText
  }

  // ── Read question ──────────────────────────────────────────────────────────

  const readQuestion = useCallback((q, afterSpeak = null) => {
    if (!q) return
    store.setVoiceState('AI_SPEAKING')
    stop()

    let announcement = ''
    if (language === 'ta') {
      if (q.section && q.section !== lastSectionRef.current) {
        announcement += `இப்போது ${q.section} நுழைகிறேன். `
        lastSectionRef.current = q.section
      }
      announcement += `கேள்வி ${q.number}. `
      if (q.sub_parts && q.sub_parts.length > 0) {
        announcement += `இந்த கேள்விக்கு ${q.sub_parts.length} பாகங்கள் உள்ளன. `
        q.sub_parts.forEach(sp => {
          announcement += `பாகம் ${sp.label}: ${sp.text}. `
        })
      } else {
        announcement += q.text
      }
      if (q.is_draw_question) {
        announcement += `. குறிப்பு: இந்த கேள்வி வரிப்படத்தை வரைய வேண்டும் என்று கேட்கிறது.`
      }
    } else {
      if (q.section && q.section !== lastSectionRef.current) {
        announcement += `Now entering ${q.section}. `
        lastSectionRef.current = q.section
      }
      announcement += `Question ${q.number}. `

      if (q.sub_parts && q.sub_parts.length > 0) {
        announcement += `This question has ${q.sub_parts.length} parts. `
        q.sub_parts.forEach(sp => {
          announcement += `Part ${sp.label}: ${sp.text}. `
        })
      } else {
        announcement += q.text
      }

      if (q.is_draw_question) {
        announcement += ` Note: this question asks you to draw a diagram.`
      }
    }

    if (q.is_draw_question) {
      speak(announcement, () => {
        const menu = buildMenuAnnouncement('draw')
        speak(menu, () => {
          setActiveMenu('draw')
          store.setVoiceState('WAITING_FOR_INPUT')
          openCommandRecognition('draw')
        })
      })
    } else if (q.has_figure) {
      const figMsg = language === 'ta' ? 'இந்த கேள்வியில் வரிப்படம் உள்ளது. ' : 'This question contains a diagram. '
      speak(announcement, () => {
        speak(figMsg + buildMenuAnnouncement('figure'), () => {
          setActiveMenu('figure')
          store.setVoiceState('WAITING_FOR_INPUT')
          openCommandRecognition('figure')
        })
      })
    } else {
      speak(announcement, () => {
        if (afterSpeak) {
          afterSpeak()
        } else {
          const menu = buildMenuAnnouncement('standard')
          speak(menu, () => {
            setActiveMenu('standard')
            store.setVoiceState('WAITING_FOR_INPUT')
            openCommandRecognition('standard')
          })
        }
      })
    }
  }, [speak, stop, store, language])

  // ── Session start ──────────────────────────────────────────────────────────

  useEffect(() => {
    if (!store.sessionStarted) return
    const q = store.getCurrentQuestion()
    if (!q) return

    const firstQNumber = q.number || '1'
    const instructionLead = (store.instructions || []).slice(0, 3)
    const sectionLead = (store.sections || []).map(s => s.name).slice(0, 4)
    
    let intro
    if (language === 'ta') {
      intro = `இப்போது தொடங்குகிறேன். ${store.examName}.`
      if (sectionLead.length > 0) intro += ` பிரிவுகள் கண்டறியப்பட்டுள்ளன: ${sectionLead.join(', ')}.`
      if (instructionLead.length > 0) intro += ` முக்கியமான வழிமுறைகள்: ${instructionLead.join(' ')}`
      intro += ` கேள்வி ${firstQNumber} இல் தொடங்குகிறேன்.`
    } else {
      const introParts = [
        `Starting now. ${store.examName}.`,
        sectionLead.length > 0 ? `Sections found: ${sectionLead.join(', ')}.` : '',
        instructionLead.length > 0 ? `Important instructions: ${instructionLead.join(' ')}` : '',
        `Beginning with Question ${firstQNumber}.`,
      ].filter(Boolean)
      intro = introParts.join(' ')
    }

    speak(intro, () => {
      readQuestion(q)
    })
  }, [store.sessionStarted, language, speak])

  // ── Command recognition (Web Speech API) ─────────────────────────────────

  const openCommandRecognition = useCallback((menuKey) => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) return

    if (recognitionRef.current && isCommandListeningRef.current) {
      try { recognitionRef.current.stop() } catch (e) {}
    }

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    const recognition = new SR()
    recognition.lang = language === 'ta' ? 'ta-IN' : 'en-US'
    recognition.continuous = true
    recognition.interimResults = false
    recognition.maxAlternatives = 5

    recognitionRef.current = recognition
    isCommandListeningRef.current = true

    const armSilenceReprompt = () => {
      if (commandSilenceRef.current) clearTimeout(commandSilenceRef.current)
      commandSilenceRef.current = setTimeout(() => {
        if (store.voiceState !== 'WAITING_FOR_INPUT' || store.isRecording) return
        const msg = language === 'ta' ? 'நான் இன்னும் கேட்டுக் கொண்டிருக்கிறேன். ' : 'I am still listening. '
        speak(msg + buildMenuAnnouncement(menuKey), () => {
          openCommandRecognition(menuKey)
        })
      }, 8000)
    }

    armSilenceReprompt()

    recognition.onresult = (event) => {
      const idx = event.results.length - 1
      const transcript = event.results[idx][0].transcript.trim().toLowerCase()
      store.logMessage('CAND', transcript)
      armSilenceReprompt()
      handleCommand(transcript, menuKey)
    }

    recognition.onerror = (e) => {
      if (e.error !== 'no-speech') {
        const msg = language === 'ta' ? 'நான் அதைப் பிடிக்கவில்லை. மீண்டும் முயற்சி செய்யவும். ' : 'I did not catch that. Please try again. '
        speak(msg + buildMenuAnnouncement(menuKey), () => {
          openCommandRecognition(menuKey)
        })
      }
    }

    recognition.onend = () => {
      if (store.voiceState === 'WAITING_FOR_INPUT' && !store.isRecording) {
        setTimeout(() => openCommandRecognition(menuKey), 500)
      } else {
        isCommandListeningRef.current = false
      }
    }

    setTimeout(() => {
      try { recognition.start() } catch (e) { console.error(e) }
    }, 600)
  }, [language, store, speak])

  // ── Command handler ────────────────────────────────────────────────────────

  const handleCommand = useCallback((transcript, menuKey) => {
    const cmd = normalizeCommandText(transcript)
    const has = (pattern) => new RegExp(pattern, 'i').test(cmd)
    const hasDigit = (digit) => new RegExp(`\\b${digit}\\b`).test(cmd)

    // Check if awaiting goto number
    if (awaitingGoto) {
      const numMatch = cmd.match(/\d+/)
      if (numMatch) {
        const targetNum = parseInt(numMatch[0])
        const targetQ = store.questions.find(q =>
          q.id === targetNum ||
          Number(q.number) === targetNum ||
          Number(q.source_number) === targetNum
        )
        if (targetQ) {
          setAwaitingGoto(false)
          store.setCurrentQuestion(store.questions.indexOf(targetQ))
          const gotoMsg = language === 'ta' ? `கேள்வி ${targetQ.number}க்குச் செல்கிறேன்.` : `Going to Question ${targetQ.number}.`
          speak(gotoMsg, () => readQuestion(targetQ))
        } else {
          const notFoundMsg = language === 'ta' 
            ? `கேள்வி ${targetNum} கிடைக்கவில்லை. நீங்கள் எந்த கேள்வி வேண்டும்?`
            : `Question ${targetNum} not found. Which question would you like?`
          speak(notFoundMsg, () => {
            openCommandRecognition(menuKey)
          })
        }
      } else {
        const askNumMsg = language === 'ta' ? 'கேள்வி எண்ணைச் சொல்லுங்கள்.' : 'Please say a question number.'
        speak(askNumMsg, () => openCommandRecognition(menuKey))
      }
      return
    }

    const q = store.getCurrentQuestion()

    // Standard menu
    if (menuKey === 'standard') {
      if (hasDigit(1) || has('repeat|again|மீண்டும்')) {
        readQuestion(q)
      } else if (hasDigit(2) || has('start|answer|begin|record|தொடங்கு|பதில்')) {
        startAnswerDictation()
      } else if (hasDigit(3) || has('go to|goto|specific|செல்')) {
        setAwaitingGoto(true)
        const gotoQMsg = language === 'ta' 
          ? 'நீங்கள் எந்த கேள்விக்குச் செல்ல விரும்புகிறீர்கள்? கேள்வி எண்ணைச் சொல்லுங்கள்.'
          : 'Which question would you like to go to? Say the question number.'
        speak(gotoQMsg, () => {
          openCommandRecognition('standard')
        })
      } else if (hasDigit(4) || has('skip|next|move on|அடுத்து|தவிர்')) {
        store.skipQuestion(q.id)
        const nextIdx = store.currentQuestionIndex + 1
        if (nextIdx < store.questions.length) {
          store.setCurrentQuestion(nextIdx)
          const skipMsg = language === 'ta'
            ? `கேள்வியை ${q.number} தவிர்கிறேன். கேள்விக்குச் செல்கிறேன் ${store.questions[nextIdx].number}.`
            : `Skipping Question ${q.number}. Moving to Question ${store.questions[nextIdx].number}.`
          speak(skipMsg, () => {
            readQuestion(store.questions[nextIdx])
          })
        } else {
          const lastQMsg = language === 'ta' ? 'நீங்கள் கடைசி கேள்விக்கு வந்துவிட்டீர்கள்.' : 'You have reached the last question.'
          speak(lastQMsg, () => {
            openCommandRecognition('standard')
          })
        }
      } else if (hasDigit(5) || has('time|remaining|left|நேரம்')) {
        const timeMsg = language === 'ta'
          ? `உங்களுக்கு ${formatTime(store.timeRemaining)} நேரம் மீதமுள்ளது.`
          : `You have ${formatTime(store.timeRemaining)} remaining.`
        speak(timeMsg, () => {
          openCommandRecognition('standard')
        })
      } else if (hasDigit(6) || has('end exam|submit|finish exam|complete exam|முடி|சமர்ப்பி')) {
        handleEndExam()
      } else if (isLikelyAnswerUtterance(transcript)) {
        // Accessibility flow: if candidate starts speaking answer directly, capture it.
        appendAnswerIfNew(q.id, transcript)
        startAnswerDictation({ silent: true })
      } else {
        const notUnderstoodMsg = language === 'ta' ? 'நான் புரிந்துக்கொள்ளவில்லை. ' : 'I did not understand. '
        speak(notUnderstoodMsg + buildMenuAnnouncement('standard'), () => {
          openCommandRecognition('standard')
        })
      }
    }

    // Figure menu
    else if (menuKey === 'figure') {
      if (hasDigit(1) || has('diagram|description|figure|வரிப்படம்|விளக்கம்')) {
        describeFigure(q)
      } else if (hasDigit(2) || has('skip|start|answer|தொடங்கு|பதில்|தவிர்')) {
        startAnswerDictation()
      } else if (isLikelyAnswerUtterance(transcript)) {
        appendAnswerIfNew(q.id, transcript)
        startAnswerDictation({ silent: true })
      } else {
        const figurePrompt = language === 'ta'
          ? 'வரிப்பட விளக்கத்தைக் கேட்க 1 சொல்லுங்கள், அல்லது பதிலைத் தொடங்க 2 சொல்லுங்கள்.'
          : 'Say 1 to hear the diagram, or 2 to start answering.'
        speak(figurePrompt, () => {
          openCommandRecognition('figure')
        })
      }
    }

    // Draw menu
    else if (menuKey === 'draw') {
      if (hasDigit(1) || has('start|description|answer|தொடங்கு|விளக்கம்|பதில்')) {
        startAnswerDictation()
      } else if (hasDigit(2) || has('skip|next|தவிர்|அடுத்து')) {
        store.skipQuestion(q.id)
        goToNext()
      } else if (hasDigit(3) || has('different|go to|question|வேறு|செல்|கேள்வி')) {
        setAwaitingGoto(true)
        speak(language === 'ta' ? 'எந்த கேள்வி?' : 'Which question?', () => openCommandRecognition('draw'))
      } else if (isLikelyAnswerUtterance(transcript)) {
        appendAnswerIfNew(q.id, transcript)
        startAnswerDictation({ silent: true })
      }
    }

    // Post-answer menu
    else if (menuKey === 'post_answer') {
      if (hasDigit(1) || has('add|more|continue|சேர்|மேலும்|தொடர்')) {
        startAnswerDictation()
      } else if (hasDigit(2) || has('hear|read|play|கேள்|படித்து|வாசி')) {
        const answer = store.answers[q.id]?.text || (language === 'ta' ? 'பதில் பதிவு செய்யப்படவில்லை.' : 'No answer recorded.')
        const answerPrefix = language === 'ta' ? 'உங்கள் பதில்: ' : 'Your answer: '
        speak(`${answerPrefix}${answer}`, () => {
          openCommandRecognition('post_answer')
        })
      } else if (hasDigit(3) || has('next|done|submit answer|அடுத்து|முடி|சமர்ப்பி')) {
        goToNext()
      } else if (hasDigit(4) || has('go to|specific|செல்|குறிப்பிட்ட')) {
        setAwaitingGoto(true)
        speak(language === 'ta' ? 'எந்த கேள்வி?' : 'Which question?', () => openCommandRecognition('post_answer'))
      } else if (hasDigit(5) || has('time|remaining|left|நேரம்')) {
        const remMsg = language === 'ta'
          ? `${formatTime(store.timeRemaining)} நேரம் மீதமுள்ளது.`
          : `${formatTime(store.timeRemaining)} remaining.`
        speak(remMsg, () => {
          openCommandRecognition('post_answer')
        })
      } else if (has('end exam|submit|finish exam|complete exam|தேர்வை முடி|சமர்ப்பி')) {
        handleEndExam()
      } else if (isLikelyAnswerUtterance(transcript)) {
        appendAnswerIfNew(q.id, transcript)
        startAnswerDictation({ silent: true })
      }
    }

    // End confirm
    else if (menuKey === 'end_confirm') {
      if (hasDigit(1) || has('submit|yes|end')) {
        handleExport()
      } else if (hasDigit(2) || has('go back|continue|no')) {
        readQuestion(q)
      }
    }

    // Error menu
    else if (menuKey === 'error') {
      if (hasDigit(1) || has('try again|retry')) {
        startAnswerDictation()
      } else if (hasDigit(2) || has('move on|next')) {
        goToNext()
      }
    }
  }, [awaitingGoto, store, speak, readQuestion, normalizeCommandText, language, appendAnswerIfNew])

  // ── Figure description ─────────────────────────────────────────────────────

  const describeFigure = useCallback(async (q) => {
    speak(language === 'ta' ? 'வரிப்பட விளக்கத்தை பெறுகிறேன். காத்திருக்கவும்.' : 'Fetching diagram description. Please wait.', null)
    try {
      const res = await fetch('/api/describe-figure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question_text: q.text,
          caption: q.caption || ''  // Include caption if available
        })
      })
      const data = await res.json()
      const desc = data.description || (language === 'ta' ? 'விளக்கம் உருவாக்க முடியவில்லை.' : 'Could not generate description.')
      setFigureDesc(desc)
      const descMsg = language === 'ta'
        ? `வரிப்பட விளக்கம்: ${desc}. மீண்டும் கேட்க 1 சொல்லுங்கள், அல்லது பதிலைத் தொடங்க 2 சொல்லுங்கள்.`
        : `Diagram description: ${desc}. Say 1 to hear it again, or 2 to start your answer.`
      speak(descMsg, () => {
        setActiveMenu('figure')
        openCommandRecognition('figure')
      })
    } catch {
      const errMsg = language === 'ta'
        ? 'வரிப்பட விளக்கத்தை ஏற்ற முடியவில்லை. உங்கள் பதிலுக்கு செல்ல 2 சொல்லுங்கள்.'
        : 'Could not load diagram description. Say 2 to proceed to your answer.'
      speak(errMsg, () => {
        openCommandRecognition('figure')
      })
    }
  }, [speak, openCommandRecognition, language])

  // ── Answer dictation ──────────────────────────────────────────────────────

  const startAnswerDictation = useCallback((options = {}) => {
    const { silent = false } = options
    const q = store.getCurrentQuestion()
    store.setVoiceState('USER_SPEAKING')
    store.setRecording(true)
    setLiveTranscript('')

    if (recognitionRef.current && isCommandListeningRef.current) {
      try { recognitionRef.current.stop() } catch (e) {}
      isCommandListeningRef.current = false
    }

    const startMsg = language === 'ta'
      ? `கேள்விக்கான உங்கள் பதிலைத் தொடங்குகிறேன் ${q.number}. தெளிவாகப் பேசவும். நான் கேட்டுக் கொண்டிருக்கிறேன்.`
      : `Starting your answer for Question ${q.number}. Speak clearly. I am listening.`

    if (silent) {
      openMicForDictation()
      return
    }

    speak(startMsg, () => {
      openMicForDictation()
    })
  }, [store, speak, language])

  const openMicForDictation = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' })
      mediaRecorderRef.current = mediaRecorder
      audioChunksRef.current = []
      isRecordingRef.current = true

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data)
      }

      mediaRecorder.start(2500)

      if (flushTimerRef.current) clearInterval(flushTimerRef.current)
      flushTimerRef.current = setInterval(() => {
        if (!isRecordingRef.current) return
        sendChunkToWhisper({ silent: true })
      }, 5000)

      // Live transcription using SpeechRecognition final+interim results
      startVAD()
    } catch (err) {
      speak(language === 'ta'
        ? 'மைக்ரோஃபோன் அணுகல் மறுக்கப்பட்டது. அனுமதி அளித்து மீண்டும் முயற்சி செய்யவும்.'
        : 'Microphone access denied. Please allow microphone access and try again.')
      store.setVoiceState('WAITING_FOR_INPUT')
      store.setRecording(false)
    }
  }, [store, speak, language])

  const startVAD = useCallback(() => {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) return

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition
    const vad = new SR()
    vad.lang = language === 'ta' ? 'ta-IN' : 'en-US'
    vad.continuous = true
    vad.interimResults = true

    recognitionRef.current = vad

    vad.onresult = (event) => {
      let interim = ''

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const phrase = event.results[i][0].transcript.trim()
        const isFinal = event.results[i].isFinal

        if (containsWakeWord(phrase)) {
          checkWakeWord(phrase)
          continue
        }

        if (isFinal && phrase.length > 1) {
          const q = store.getCurrentQuestion()
          if (!q) continue
          lastSentenceRef.current = phrase
          setErrorRetries(0)

          // Always commit final recognized speech so answers are never lost.
          appendAnswerIfNew(q.id, phrase)
          setLiveTranscript(phrase)
        } else if (!isFinal) {
          interim += ` ${phrase}`
        }
      }

      const interimText = interim.trim()
      if (interimText) setLiveTranscript(interimText)
    }

    vad.onend = () => {
      recognitionActiveRef.current = false
      // During exam (while isRecordingRef.current is true), ALWAYS restart recognition
      // This ensures mic is ALWAYS listening to catch user's response
      if (isRecordingRef.current) {
        try {
          vad.start()
          recognitionActiveRef.current = true
        } catch (e) {}
      }
    }

    try {
      vad.start()
      recognitionActiveRef.current = true
    } catch (e) {}
  }, [language, store, appendAnswerIfNew])

  const checkWakeWord = useCallback((text) => {
    const cmd = normalizeWakeText(text)

    if (!cmd.includes('aria')) return

    const logCmd = (label) => store.logMessage('CAND', `ARIA command: ${label}`)

    if (/(pause|hold|wait|நிறுத்து|இடைநிறுத்து|இடை|பாஸ்)/.test(cmd)) {
      logCmd('pause')
      pauseRecording()
    } else if (/(resume|start|continue|தொடர்|தொடங்கு|மீண்டும் தொடங்கு|ரெஸ்யூம்)/.test(cmd)) {
      logCmd('resume')
      resumeRecording()
    } else if (/(time|left|remaining|நேரம்|எவ்வளவு நேரம்)/.test(cmd)) {
      logCmd('time')
      const timeMsg = language === 'ta'
        ? `உங்களுக்கு ${formatTime(store.timeRemaining)} நேரம் மீதமுள்ளது.`
        : `You have ${formatTime(store.timeRemaining)} remaining.`
      speak(timeMsg, () => {
        // Restart VAD if still recording
        if (isRecordingRef.current) startVAD()
      })
    } else if (/(restart|clear|மீண்டும்|அழி|திரும்ப)/.test(cmd)) {
      logCmd('restart')
      store.saveAnswer(store.getCurrentQuestion().id, '')
      const clearMsg = language === 'ta'
        ? 'பதிலை அழித்துவிட்டேன். மீண்டும் தொடங்க ARIA RESUME சொல்லுங்கள்.'
        : 'Answer cleared. Say ARIA RESUME to start again.'
      speak(clearMsg, () => {
        store.setVoiceState('WAITING_FOR_INPUT')
        // Restart VAD if still recording
        if (isRecordingRef.current) startVAD()
      })
    } else if (/(save|சேமி)/.test(cmd)) {
      logCmd('save')
      const saveMsg = language === 'ta' ? 'பதிலைச் சேமித்துவிட்டேன்.' : 'Answer saved.'
      speak(saveMsg, () => {
        // Restart VAD if still recording
        if (isRecordingRef.current) startVAD()
      })
    } else if (/(done|stop|finish|submit|முடி|முடித்து|சமர்ப்பி)/.test(cmd)) {
      logCmd('done')
      stopRecording()
    } else {
      const ariaHelpMsg = language === 'ta'
        ? 'ARIA கேட்டுக் கொண்டிருக்கிறது. நிறுத்து, இடையில் நிறுத்து, மீண்டும் தொடங்கு, நேரம், மீண்டும் செய், சேமி அல்லது முடி சொல்லுங்கள்.'
        : 'ARIA is listening. Say STOP, PAUSE, RESUME, TIME, RESTART, SAVE, or DONE.'
      speak(ariaHelpMsg, () => {
        // Restart VAD if still recording
        if (isRecordingRef.current) startVAD()
      })
    }
  }, [speak, store, normalizeWakeText, language, startVAD])

  const sendChunkToWhisper = useCallback(async ({ silent = false } = {}) => {
    if (audioChunksRef.current.length === 0) return

    store.setVoiceState('PROCESSING')
    const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' })
    audioChunksRef.current = []

    try {
      const formData = new FormData()
      formData.append('file', blob, 'chunk.webm')
      formData.append('language', language)

      const res = await fetch('/api/transcribe', { method: 'POST', body: formData })
      const data = await res.json()
      const text = data.text?.trim()
      const hadBackendError = !!data.error

      if (text && text.length > 2) {
        const q = store.getCurrentQuestion()
        if (!q) return
        lastSentenceRef.current = text
        setErrorRetries(0)
        appendAnswerIfNew(q.id, text)
        if (!silent) {
          const recordedMsg = language === 'ta'
            ? `பதிவுசெய்யப்பட்டது: ${text}. பேசிக் கொண்டிருங்கள், அல்லது ARIA முடி சொல்லவும் முடிக்க.`
            : `Recorded: ${text}. Continue speaking, or say ARIA DONE to finish.`
          speak(recordedMsg, () => {
            // Restart VAD after ARIA speaks to keep microphone active
            if (isRecordingRef.current) startVAD()
          })
        }
      } else {
        const q = store.getCurrentQuestion()
        const fallbackText = (lastSentenceRef.current || '').trim()
        if (q && fallbackText.length > 1) {
          appendAnswerIfNew(q.id, fallbackText)
          if (!silent) {
            const okMsg = language === 'ta'
              ? 'உங்கள் பதில் பதிவு செய்யப்பட்டது. தொடரலாம்.'
              : 'Your answer was captured. You may continue.'
            speak(okMsg, () => {
              if (isRecordingRef.current) startVAD()
            })
          }
        } else if (!silent && hadBackendError) {
          const errMsg = language === 'ta'
            ? 'பதிவு சேவையில் சிக்கல் உள்ளது. தயவுசெய்து தொடர்ந்து பேசுங்கள்; உங்கள் குரலை மீண்டும் பிடிக்கிறேன்.'
            : 'There is a temporary transcription issue. Please continue speaking; I will keep listening.'
          speak(errMsg, () => {
            if (isRecordingRef.current) startVAD()
          })
        } else if (!silent) {
          handleDictationError()
        }
      }
    } catch {
      if (!silent) handleDictationError()
    } finally {
      store.setVoiceState('USER_SPEAKING')
    }
  }, [store, language, speak, startVAD, appendAnswerIfNew])

  const handleDictationError = useCallback(() => {
    const retries = errorRetries + 1
    setErrorRetries(retries)

    if (retries >= 2) {
      const difficultyMsg = language === 'ta'
        ? 'நான் கேட்பதில் சிரமம் உள்ளது. உங்கள் பதிலை இதுவரை சேமித்துவிட்டேன். மீண்டும் முயற்சி செய்ய 1 சொல்லுங்கள், அல்லது முன்னேற 2 சொல்லுங்கள்.'
        : 'I am having difficulty hearing. Your answer so far has been saved. Say 1 to try again, or 2 to move on.'
      speak(difficultyMsg, () => {
        stopRecording({ skipPostMenu: true })
        setActiveMenu('error')
        store.setVoiceState('WAITING_FOR_INPUT')
        openCommandRecognition('error')
      })
    } else {
      const last = lastSentenceRef.current
      let msg
      if (language === 'ta') {
        msg = last
          ? `நான் அதைப் பிடிக்கவில்லை. உங்கள் கடைசி பதிவுசெய்யப்பட்ட வாக்கியம்: ${last}. அதிலிருந்து தொடர்ந்து பேசவும்.`
          : 'நான் அதை தெளிவாகப் பிடிக்கவில்லை. தொடர்ந்து பேசவும்.'
      } else {
        msg = last
          ? `I did not catch that. Your last recorded sentence was: ${last}. Please continue from there.`
          : `I did not catch that clearly. Please continue speaking.`
      }
      speak(msg)
    }
  }, [errorRetries, speak, store, openCommandRecognition, language])

  const stopRecording = useCallback((options = {}) => {
    const { skipPostMenu = false } = options
    isRecordingRef.current = false
    recognitionActiveRef.current = false
    store.setRecording(false)
    clearTimeout(silenceTimerRef.current)
    if (flushTimerRef.current) {
      clearInterval(flushTimerRef.current)
      flushTimerRef.current = null
    }
    if (commandSilenceRef.current) {
      clearTimeout(commandSilenceRef.current)
      commandSilenceRef.current = null
    }

    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch (e) {}
    }
    if (mediaRecorderRef.current) {
      try { mediaRecorderRef.current.requestData() } catch (e) {}
      try { mediaRecorderRef.current.stop() } catch (e) {}
      mediaRecorderRef.current.stream?.getTracks().forEach(t => t.stop())
    }

    // Clear sent chunks tracking for next question
    sentChunksRef.current.clear()

    sendChunkToWhisper({ silent: true }).finally(() => {
      if (skipPostMenu) {
        return
      }
      const q = store.getCurrentQuestion()
      let answer = store.answers[q?.id]?.text || ''
      if (!answer.trim() && lastSentenceRef.current?.trim()) {
        appendAnswerIfNew(q?.id, lastSentenceRef.current)
        answer = `${lastSentenceRef.current}`
      }
      const lastTwo = answer.split('.').filter(Boolean).slice(-2).join('.') + '.'
      setLiveTranscript('')

      const postMsg = language === 'ta'
        ? `கேள்வி ${q?.number}க்கான உங்கள் பதில் பதிவுசெய்யப்பட்டது. ${lastTwo ? `சுருக்கம்: ${lastTwo}` : ''} ${buildMenuAnnouncement('post_answer')}`
        : `Your answer for Question ${q?.number} has been recorded. ${lastTwo ? `Summary: ${lastTwo}` : ''} ${buildMenuAnnouncement('post_answer')}`

      speak(postMsg, () => {
        setActiveMenu('post_answer')
        store.setVoiceState('WAITING_FOR_INPUT')
        openCommandRecognition('post_answer')
      })
    })
  }, [store, speak, openCommandRecognition, sendChunkToWhisper, language, appendAnswerIfNew])

  const pauseRecording = useCallback(() => {
    store.setPaused(true)
    // Only pause media recording, NOT speech recognition
    // Keep microphone always listening so we can hear "ARIA RESUME" immediately
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.pause()
    }
    // DO NOT stop recognition - it keeps listening for ARIA RESUME command
    const pauseMsg = language === 'ta'
      ? 'பதிவு நிறுத்தப்பட்டுள்ளது. உங்கள் பதிலைத் தொடர ARIA RESUME சொல்லுங்கள்.'
      : 'Paused. Say ARIA RESUME to continue your answer.'
    speak(pauseMsg)
  }, [store, speak, language])

  const resumeRecording = useCallback(() => {
    store.setPaused(false)
    if (mediaRecorderRef.current?.state === 'paused') {
      mediaRecorderRef.current.resume()
    }
    // Recognition should already be running (we didn't stop it in pause)
    // But ensure it's active just in case
    if (!recognitionActiveRef.current) {
      startVAD()
    }
    const resumeMsg = language === 'ta'
      ? 'உங்கள் பதிலைத் தொடர்கிறேன். பேசிக் கொண்டிருங்கள்.'
      : 'Resuming your answer. Continue.'
    speak(resumeMsg)
  }, [store, speak, startVAD, language])

  const goToNext = useCallback(() => {
    const nextIdx = store.currentQuestionIndex + 1
    if (nextIdx < store.questions.length) {
      store.setCurrentQuestion(nextIdx)
      readQuestion(store.questions[nextIdx])
    } else {
      const allQMsg = language === 'ta'
        ? 'நீங்கள் எல்லா கேள்விகளுக்கு பதிலளித்துவிட்டீர்கள். '
        : 'You have answered all questions. '
      speak(allQMsg + buildMenuAnnouncement('end_confirm'), () => {
        setActiveMenu('end_confirm')
        openCommandRecognition('end_confirm')
      })
    }
  }, [store, speak, readQuestion, openCommandRecognition, language])

  // ── End exam ───────────────────────────────────────────────────────────────

  const handleEndExam = useCallback(() => {
    const answered = store.getAnsweredCount()
    const total = store.totalQuestions
    const unanswered = store.questions
      .filter(q => !store.answers[q.id]?.text?.trim())
      .map(q => `Question ${q.number}`)

    let msg
    if (language === 'ta') {
      msg = `நீங்கள் ${answered} இல் ${total} கேள்விகளை முடித்துவிட்டீர்கள். `
      if (unanswered.length > 0) msg += `பதிலளிக்கப்படாயவை: ${unanswered.join(', ')}. `
      else msg += 'எல்லா கேள்விகளுக்கு பதிலளிக்கப்பட்டுள்ளது. '
    } else {
      msg = `You have completed ${answered} of ${total} questions. ` +
        (unanswered.length > 0 ? `Unanswered: ${unanswered.join(', ')}. ` : 'All questions answered. ')
    }
    msg += buildMenuAnnouncement('end_confirm')

    speak(msg, () => {
      setActiveMenu('end_confirm')
      store.setVoiceState('WAITING_FOR_INPUT')
      openCommandRecognition('end_confirm')
    })
  }, [store, speak, openCommandRecognition, language])

  const handleExport = useCallback(async (formatOverride = null) => {
    const selectedFormat = (formatOverride || exportFormat || 'txt').toLowerCase()
    stopRecording({ skipPostMenu: true })
    setLiveTranscript('')
    const exportingMsg = language === 'ta' ? 'உங்கள் பதிலை ஏற்றுமதி செய்கிறேன். பொறுமையாக கொள்ளவும்.' : 'Exporting your answers. Please wait.'
    speak(exportingMsg, async () => {
      try {
        const res = await fetch('/api/export', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            candidateName: store.candidateName,
            examName: store.examName,
            questions: store.questions,
            answers: store.answers,
            language: store.language,
            timeElapsed: store.timeElapsed,
            format: selectedFormat,
          })
        })
        const blob = await res.blob()
        const url = URL.createObjectURL(blob)
        const responseFormat = (res.headers.get('x-export-format') || '').toLowerCase()
        const contentType = (res.headers.get('content-type') || '').toLowerCase()
        const ext = responseFormat === 'pdf' || contentType.includes('pdf') ? 'pdf' : 'txt'
        const a = document.createElement('a')
        a.href = url
        a.download = `VoiceScribe_${store.candidateName}_${Date.now()}.${ext}`
        a.click()
        URL.revokeObjectURL(url)
        const successMsg = language === 'ta'
          ? 'உங்கள் பதிலை சேமித்துவிட்டேன். தேர்வு அமர்வு இப்போது முடிந்துவிட்டது. நன்றி.'
          : 'Your answers have been saved. The exam session is now complete. Thank you.'
        speak(successMsg)
        setSubmitted(true)
        if (onComplete) onComplete()
      } catch {
        const failMsg = language === 'ta'
          ? 'ஏற்றுமதி தோல்வியடைந்தது. மீண்டும் முயற்சி செய்யவும் அல்லது உங்கள் மேலாளரைத் தொடர்பு கொள்ளவும்.'
          : 'Export failed. Please try again or contact your invigilator.'
        speak(failMsg)
      }
    })
  }, [store, speak, stopRecording, onComplete, exportFormat, language])

  // ── Timer callbacks ────────────────────────────────────────────────────────

  const handleTimeUp = useCallback(() => {
    if (timeUpHandledRef.current) return
    timeUpHandledRef.current = true

    stopRecording({ skipPostMenu: true })
    const timeUpMsg = language === 'ta'
      ? 'நேரம் முடிந்துவிட்டது. உங்கள் பதிலை இப்போது சேமிக்கிறேன்.'
      : 'Time is up. Saving your answers now.'
    speak(timeUpMsg, () => {
      handleExport()
    })
  }, [language, speak, stopRecording, handleExport])

  const handleReminder = useCallback((label) => {
    if (timeUpHandledRef.current) return
    const timeMsg = language === 'ta' ? `நேர சரிபார்ப்பு — ${label}. தொடர்கிறது.` : `Time check — ${label}. Continuing.`
    speak(timeMsg, () => {
      if (store.voiceState === 'WAITING_FOR_INPUT' && !store.isRecording) {
        openCommandRecognition('standard')
      }
    })
  }, [speak, store, language, openCommandRecognition])

  useEffect(() => {
    if (!store.sessionStarted) {
      timeUpHandledRef.current = false
    }
  }, [store.sessionStarted])

  useExamTimer(handleTimeUp, handleReminder)

  // ── Start button ───────────────────────────────────────────────────────────

  if (!store.sessionStarted) {
    return (
      <div style={{
        minHeight: '100vh',
        backgroundColor: '#151210',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: "'Inter', system-ui, sans-serif"
      }}>
        <div style={{ textAlign: 'center', maxWidth: '480px', padding: '0 24px' }}>
          <h2 style={{ fontSize: '32px', fontWeight: '700', color: '#e8e0d4', marginBottom: '12px' }}>
            {language === 'ta' ? 'தொடங்க தயாராக உள்ளது' : 'Ready to Begin'}
          </h2>
          <p style={{ color: '#7a7060', marginBottom: '8px', fontSize: '15px' }}>
            {store.examName || (language === 'ta' ? 'தேர்வு' : 'Examination')}
          </p>
          <p style={{ color: '#7a7060', marginBottom: '8px', fontSize: '14px' }}>
            {language === 'ta'
              ? `${store.totalQuestions} கேள்விகள் · ${formatTime(store.examDuration)}`
              : `${store.totalQuestions} questions · ${formatTime(store.examDuration)}`}
          </p>
          <p style={{ color: '#7a7060', marginBottom: '40px', fontSize: '14px' }}>
            {language === 'ta' ? 'மொழி: தமிழ்' : `Language: ${store.language === 'ta' ? 'Tamil' : 'English'}`}
          </p>

          <div style={{
            backgroundColor: '#1f1a16',
            border: '1px solid #2e261f',
            borderRadius: '12px',
            padding: '20px',
            marginBottom: '32px',
            textAlign: 'left'
          }}>
            <p style={{ fontSize: '12px', fontWeight: '600', color: '#8aa297',
              letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: '12px' }}>
              {language === 'ta' ? 'அவசர கட்டளைகள்' : 'Emergency Commands'}
            </p>
            {[
              ['ARIA PAUSE', language === 'ta' ? 'பதிவை இடையில் நிறுத்து' : 'Pause recording mid-answer'],
              ['ARIA RESUME', language === 'ta' ? 'இடைநிறுத்தத்திற்குப் பிறகு தொடரவும்' : 'Resume after pause'],
              ['ARIA TIME', language === 'ta' ? 'மீதமுள்ள நேரத்தை கேட்க' : 'Hear time remaining'],
              ['ARIA RESTART', language === 'ta' ? 'தற்போதைய பதிலை அழிக்க' : 'Clear current answer'],
              ['ARIA DONE', language === 'ta' ? 'தற்போதைய பதிலை முடி' : 'Finish current answer'],
            ].map(([cmd, desc]) => (
              <div key={cmd} style={{ display: 'flex', gap: '12px', marginBottom: '8px' }}>
                <span style={{ fontSize: '12px', fontFamily: 'monospace',
                  color: '#b0b698', minWidth: '120px' }}>{cmd}</span>
                <span style={{ fontSize: '12px', color: '#6a5a4a' }}>{desc}</span>
              </div>
            ))}
          </div>

          <button
            onClick={() => store.startSession()}
            style={{
              width: '100%',
              padding: '16px',
              fontSize: '16px',
              fontWeight: '700',
              borderRadius: '10px',
              border: 'none',
              backgroundColor: '#7e3e1a',
              color: '#e8e0d4',
              cursor: 'pointer',
              letterSpacing: '0.04em'
            }}
          >
            {language === 'ta' ? 'தேர்வை தொடங்கு' : 'Start Examination'}
          </button>
        </div>
      </div>
    )
  }

  // ── Main exam UI ───────────────────────────────────────────────────────────

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: '#151210',
      fontFamily: "'Inter', system-ui, sans-serif",
      display: 'flex',
      flexDirection: 'column'
    }}>
      {/* Top bar */}
      <div style={{
        padding: '16px 32px',
        borderBottom: '1px solid #2a211a',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: '#1a1612'
      }}>
        <div>
          <span style={{ fontSize: '12px', color: '#7a7060', letterSpacing: '0.06em',
            textTransform: 'uppercase' }}>VoiceScribe-AI</span>
          <p style={{ fontSize: '14px', color: '#e8e0d4', fontWeight: '600', marginTop: '2px' }}>
            {store.examName || 'Examination Session'}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
          {/* Recording indicator */}
          {store.isRecording && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <div style={{
                width: '8px', height: '8px', borderRadius: '50%',
                backgroundColor: '#c0614a',
                animation: 'pulse 1s infinite'
              }} />
              <span style={{ fontSize: '12px', color: '#c0614a', fontWeight: '600' }}>
                RECORDING
              </span>
            </div>
          )}
          <Timer />
        </div>
      </div>

      <div style={{
        position: 'fixed',
        right: '18px',
        top: '120px',
        width: '220px',
        backgroundColor: '#1f1a16',
        border: '1px solid #2e261f',
        borderRadius: '10px',
        padding: '10px 12px',
        zIndex: 20,
      }}>
        <p style={{ fontSize: '11px', color: '#8aa297', fontWeight: '700', marginBottom: '8px' }}>
          {language === 'ta' ? 'அவசர ARIA கட்டளைகள்' : 'Emergency ARIA Commands'}
        </p>
        {[
          'ARIA PAUSE',
          'ARIA RESUME',
          'ARIA TIME',
          'ARIA RESTART',
          'ARIA DONE',
        ].map((item) => (
          <p key={item} style={{ fontSize: '11px', color: '#b0b698', marginBottom: '4px', fontFamily: 'monospace' }}>
            {item}
          </p>
        ))}
      </div>

      {/* Main content */}
      <div style={{ flex: 1, padding: '32px', maxWidth: '800px', width: '100%', margin: '0 auto' }}>

        {/* Question */}
        {currentQ && (
          <div style={{
            backgroundColor: '#1f1a16',
            border: '1px solid #2e261f',
            borderRadius: '12px',
            padding: '28px',
            marginBottom: '24px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between',
              alignItems: 'flex-start', marginBottom: '16px' }}>
              <span style={{
                fontSize: '11px', fontWeight: '700', letterSpacing: '0.1em',
                color: '#8aa297', textTransform: 'uppercase'
              }}>
                Question {currentQ.number}
                {currentQ.marks && ` · ${currentQ.marks} marks`}
              </span>
              <div style={{ display: 'flex', gap: '8px' }}>
                {currentQ.is_draw_question && (
                  <span style={{ fontSize: '10px', padding: '2px 8px', borderRadius: '8px',
                    backgroundColor: '#2a1f16', color: '#b0b698', border: '1px solid #3a2a1a' }}>
                    DIAGRAM QUESTION
                  </span>
                )}
                {currentQ.has_figure && (
                  <span style={{ fontSize: '10px', padding: '2px 8px', borderRadius: '8px',
                    backgroundColor: '#1a2220', color: '#8aa297', border: '1px solid #2a3530' }}>
                    CONTAINS FIGURE
                  </span>
                )}
              </div>
            </div>
            <p style={{ fontSize: '16px', color: '#e8e0d4', lineHeight: '1.7' }}>
              {currentQ.text}
            </p>
          </div>
        )}

        {/* Answer so far */}
        {store.answers[currentQ?.id]?.text && (
          <div style={{
            backgroundColor: '#1a201e',
            border: '1px solid #2a3530',
            borderRadius: '12px',
            padding: '20px',
            marginBottom: '24px'
          }}>
            <p style={{ fontSize: '11px', fontWeight: '700', letterSpacing: '0.08em',
              color: '#8aa297', textTransform: 'uppercase', marginBottom: '10px' }}>
              Your Answer
            </p>
            <p style={{ fontSize: '14px', color: '#c8d4c0', lineHeight: '1.7' }}>
              {store.answers[currentQ.id].text}
            </p>
          </div>
        )}

        <div style={{ display: 'flex', gap: '10px', marginBottom: '16px', flexWrap: 'wrap' }}>
          <select
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value)}
            style={{
              padding: '10px 12px', borderRadius: '8px',
              border: '1px solid #2e261f', backgroundColor: '#1f1a16',
              color: '#b0b698', fontSize: '12px', fontWeight: '700'
            }}
          >
            <option value="txt">Export TXT</option>
            <option value="pdf">Export PDF</option>
          </select>

          <button
            onClick={() => {
              if (store.isRecording) {
                stopRecording()
              } else {
                goToNext()
              }
            }}
            style={{
              padding: '10px 14px', borderRadius: '8px',
              border: '1px solid #2a3530', backgroundColor: '#1a2218',
              color: '#8aa297', fontSize: '12px', fontWeight: '700', cursor: 'pointer'
            }}
          >
            Submit Answer and Next
          </button>
          <button
            onClick={() => handleExport()}
            style={{
              padding: '10px 14px', borderRadius: '8px',
              border: '1px solid #7e3e1a', backgroundColor: '#2a1a0e',
              color: '#e8e0d4', fontSize: '12px', fontWeight: '700', cursor: 'pointer'
            }}
          >
            End Exam and Submit
          </button>
        </div>

        {store.isRecording && (
          <div style={{
            backgroundColor: '#1a1f1d',
            border: '1px solid #2a3530',
            borderRadius: '10px',
            padding: '12px 14px',
            marginBottom: '16px'
          }}>
            <p style={{ fontSize: '11px', color: '#8aa297', marginBottom: '6px', fontWeight: '700' }}>
              Live Transcript
            </p>
            <p style={{ fontSize: '13px', color: '#c8d4c0', minHeight: '20px' }}>
              {liveTranscript || 'Listening...'}
            </p>
          </div>
        )}

        {/* Status */}
        <div style={{
          backgroundColor: '#1f1a16',
          border: '1px solid #2e261f',
          borderRadius: '10px',
          padding: '16px 20px',
          marginBottom: '24px'
        }}>
          <p style={{ fontSize: '12px', color: '#7a7060', marginBottom: '4px' }}>
            {language === 'ta' ? 'ARIA நிலை' : 'ARIA Status'}
          </p>
          <p style={{ fontSize: '14px', color: '#b0b698', fontWeight: '500' }}>
            {store.voiceState === 'AI_SPEAKING' && (language === 'ta' ? 'ARIA பேசுகிறது...' : 'ARIA is speaking...')}
            {store.voiceState === 'WAITING_FOR_INPUT' && (language === 'ta'
              ? `உங்கள் பதிலுக்காக காத்திருக்கிறது — ${buildMenuAnnouncement(activeMenu).slice(0, 80)}...`
              : `Waiting for your response — ${buildMenuAnnouncement(activeMenu).slice(0, 80)}...`)}
            {store.voiceState === 'USER_SPEAKING' && (language === 'ta' ? 'உங்கள் பதிலை கேட்கிறது...' : 'Listening to your answer...')}
            {store.voiceState === 'PROCESSING' && (language === 'ta' ? 'குரலை செயலாக்குகிறது...' : 'Processing speech...')}
            {store.voiceState === 'IDLE' && (language === 'ta' ? 'தயார்' : 'Ready')}
          </p>
        </div>

        {/* ARIA conversation log */}
        <ARIALog />

        {/* Question progress */}
        <div style={{ marginTop: '20px', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {store.questions.map((q, i) => {
            const hasAnswer = store.answers[q.id]?.text?.trim().length > 0
            const isCurrent = i === store.currentQuestionIndex
            const isSkipped = store.skipped.includes(q.id)
            return (
              <div
                key={q.id}
                style={{
                  width: '32px', height: '32px',
                  borderRadius: '6px',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: '11px', fontWeight: '600',
                  border: isCurrent ? '2px solid #7e3e1a' : '1px solid #2e261f',
                  backgroundColor: isCurrent ? '#2a1a0e' :
                    hasAnswer ? '#1a2218' :
                    isSkipped ? '#201818' : '#1f1a16',
                  color: isCurrent ? '#e8e0d4' :
                    hasAnswer ? '#8aa297' :
                    isSkipped ? '#6a4040' : '#4a3f35'
                }}
              >
                {q.number}
              </div>
            )
          })}
        </div>
      </div>
{/* Visual command buttons — for each menu state */}
        <div style={{ marginTop: '24px' }}>
          {store.voiceState === 'WAITING_FOR_INPUT' && activeMenu === 'standard' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
              {[
                ['1', 'Repeat Question', () => readQuestion(currentQ)],
                ['2', 'Start Answer', () => startAnswerDictation()],
                ['3', 'Go to Question...', () => {
                  setAwaitingGoto(true)
                  speak(language === 'ta' ? 'எந்த கேள்வி? எண்ணை சொல்லுங்கள்.' : 'Which question? Say the number.')
                }],
                ['4', 'Skip / Next', () => {
                  store.skipQuestion(currentQ?.id)
                  goToNext()
                }],
                ['5', 'Time Remaining', () => speak(language === 'ta' ? `${formatTime(store.timeRemaining)} நேரம் மீதமுள்ளது.` : `${formatTime(store.timeRemaining)} remaining.`)],
                ['6', 'End Exam', () => handleEndExam()],
              ].map(([num, label, action]) => (
                <button key={num} onClick={action}
                  style={{
                    padding: '12px 8px', borderRadius: '8px',
                    border: '1px solid #2e261f', backgroundColor: '#1f1a16',
                    color: '#b0b698', fontSize: '12px', fontWeight: '600',
                    cursor: 'pointer', textAlign: 'center'
                  }}
                  onMouseEnter={e => e.target.style.backgroundColor = '#2a211a'}
                  onMouseLeave={e => e.target.style.backgroundColor = '#1f1a16'}
                >
                  <div style={{ fontSize: '16px', color: '#7e3e1a',
                    fontWeight: '700', marginBottom: '4px' }}>{num}</div>
                  {label}
                </button>
              ))}
            </div>
          )}

          {store.voiceState === 'WAITING_FOR_INPUT' && activeMenu === 'post_answer' && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
              {[
                ['1', 'Add More', () => startAnswerDictation()],
                ['2', 'Hear Answer', () => {
                  const ans = store.answers[currentQ?.id]?.text || 'No answer.'
                  speak(ans)
                }],
                ['3', 'Next Question', () => goToNext()],
                ['4', 'Go to Question...', () => {
                  setAwaitingGoto(true)
                  speak(language === 'ta' ? 'எந்த கேள்வி?' : 'Which question?')
                }],
                ['5', 'Time Left', () => speak(language === 'ta' ? `${formatTime(store.timeRemaining)} நேரம் மீதமுள்ளது.` : `${formatTime(store.timeRemaining)} remaining.`)],
              ].map(([num, label, action]) => (
                <button key={num} onClick={action}
                  style={{
                    padding: '12px 8px', borderRadius: '8px',
                    border: '1px solid #2e261f', backgroundColor: '#1f1a16',
                    color: '#b0b698', fontSize: '12px', fontWeight: '600',
                    cursor: 'pointer', textAlign: 'center'
                  }}
                  onMouseEnter={e => e.target.style.backgroundColor = '#2a211a'}
                  onMouseLeave={e => e.target.style.backgroundColor = '#1f1a16'}
                >
                  <div style={{ fontSize: '16px', color: '#7e3e1a',
                    fontWeight: '700', marginBottom: '4px' }}>{num}</div>
                  {label}
                </button>
              ))}
            </div>
          )}

          {store.isRecording && (
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
              <button onClick={() => pauseRecording()}
                style={{
                  padding: '12px 24px', borderRadius: '8px',
                  border: '1px solid #3d3228', backgroundColor: '#2a1f16',
                  color: '#b0b698', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
                }}>
                Pause Answer
              </button>
              <button onClick={() => stopRecording()}
                style={{
                  padding: '12px 24px', borderRadius: '8px',
                  border: '1px solid #7e3e1a', backgroundColor: '#7e3e1a',
                  color: '#e8e0d4', fontSize: '13px', fontWeight: '600', cursor: 'pointer'
                }}>
                Done Answering
              </button>
            </div>
          )}
        </div>
      {/* Floating buttons */}
      <FloatingButtons
        onRecord={startAnswerDictation}
        onStop={stopRecording}
        onRepeat={() => readQuestion(currentQ)}
        onHelp={() => speak((language === 'ta' ? 'கிடைக்கும் கட்டளைகள்: ' : 'Available commands: ') + buildMenuAnnouncement(activeMenu))}
      />

      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.3; }
        }
      `}</style>
    </div>
  )
}