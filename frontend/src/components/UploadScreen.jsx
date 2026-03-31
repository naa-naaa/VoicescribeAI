import { useState } from 'react'
import axios from 'axios'
import { useExamStore } from '../store/examStore'

export default function UploadScreen({ onDone }) {
  const { candidateName, setQuestions, language } = useExamStore()
  const isTamil = language === 'ta'
  const [mode, setMode] = useState('text')
  const [textInput, setTextInput] = useState('')
  const [file, setFile] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [durationNeeded, setDurationNeeded] = useState(false)
  const [manualDuration, setManualDuration] = useState('')
  const [parsedData, setParsedData] = useState(null)

  const parseHMS = (raw) => {
    const m = raw.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})$/)
    if (!m) return 0
    const h = Number(m[1])
    const mm = Number(m[2])
    const ss = Number(m[3])
    if (mm > 59 || ss > 59) return 0
    return h * 3600 + mm * 60 + ss
  }

  const handleSubmit = async () => {
    setLoading(true)
    setError('')
    try {
      let response
      if (mode === 'text') {
        response = await axios.post('/api/parse-qp', { text: textInput })
      } else {
        const formData = new FormData()
        formData.append('file', file)
        formData.append('mode', mode)
        response = await axios.post('/api/parse-qp-file', formData)
      }
      const data = response.data
      if (!data.duration_found) {
        setParsedData(data)
        setDurationNeeded(true)
      } else {
        setQuestions(data.questions, data.duration, {
          instructions: data.instructions,
          sections: data.sections,
        })
        onDone()
      }
    } catch (err) {
      const detail = err?.response?.data?.detail
      setError(
        detail
          ? (isTamil ? `தோல்வி: ${detail}` : `Failed: ${detail}`)
          : (isTamil ? 'கேள்வித்தாளை செயலாக்க முடியவில்லை. மீண்டும் முயற்சி செய்யவும்.' : 'Failed to process question paper. Please try again.')
      )
    } finally {
      setLoading(false)
    }
  }

  const handleDurationConfirm = () => {
    const secs = parseHMS(manualDuration)
    if (!secs) return
    setQuestions(parsedData.questions, secs, {
      instructions: parsedData.instructions,
      sections: parsedData.sections,
    })
    onDone()
  }

  const canSubmit = mode === 'text' ? textInput.trim().length > 0 : file !== null

  if (durationNeeded) {
    return (
      <div style={{
        minHeight: '100vh', backgroundColor: '#151210',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '40px 24px', fontFamily: "'Inter', system-ui, sans-serif"
      }}>
        <div style={{ width: '100%', maxWidth: '440px' }}>
          <h2 style={{ fontSize: '28px', fontWeight: '700', color: '#e8e0d4',
            marginBottom: '8px' }}>
            {isTamil ? 'தேர்வு நேரம் அமைக்கவும்' : 'Set Exam Duration'}
          </h2>
          <p style={{ color: '#7a7060', marginBottom: '32px', fontSize: '14px' }}>
            {isTamil
              ? `கேள்வித்தாளில் இருந்து நேரத்தை கண்டறிய முடியவில்லை. ${parsedData?.total || 0} கேள்விகள் கண்டறியப்பட்டன.`
              : `Could not detect duration from the question paper. Found ${parsedData?.total} questions.`}
          </p>
          <label style={{ display: 'block', fontSize: '12px', fontWeight: '600',
            letterSpacing: '0.08em', textTransform: 'uppercase',
            color: '#9a9473', marginBottom: '10px' }}>
            {isTamil ? 'நேரம் (HH:MM:SS)' : 'Duration (HH:MM:SS)'}
          </label>
          <input
            value={manualDuration}
            onChange={(e) => setManualDuration(e.target.value)}
            placeholder="02:30:00"
            style={{
              width: '100%',
              marginBottom: '28px',
              padding: '14px 16px',
              fontSize: '16px',
              borderRadius: '10px',
              border: '1px solid #2e261f',
              backgroundColor: '#1f1a16',
              color: '#e8e0d4',
              outline: 'none',
            }}
          />
          <button onClick={handleDurationConfirm}
            disabled={!parseHMS(manualDuration)}
            style={{
              width: '100%', padding: '16px', fontSize: '15px', fontWeight: '600',
              borderRadius: '10px', border: 'none',
              backgroundColor: parseHMS(manualDuration) ? '#7e3e1a' : '#2a211a',
              color: parseHMS(manualDuration) ? '#e8e0d4' : '#4a3f35',
              cursor: parseHMS(manualDuration) ? 'pointer' : 'not-allowed'
            }}>
            {isTamil ? 'தேர்வை தொடங்கு' : 'Start Exam'}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div style={{
      minHeight: '100vh', backgroundColor: '#151210',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '40px 24px', fontFamily: "'Inter', system-ui, sans-serif"
    }}>
      <div style={{ width: '100%', maxWidth: '620px' }}>
        <div style={{ textAlign: 'center', marginBottom: '40px' }}>
          <h2 style={{ fontSize: '36px', fontWeight: '700', letterSpacing: '-0.02em',
            color: '#e8e0d4', marginBottom: '8px' }}>
            {isTamil ? 'கேள்வித்தாளை பதிவேற்று' : 'Upload Question Paper'}
          </h2>
          <p style={{ fontSize: '15px', color: '#7a7060' }}>
            {isTamil ? 'வரவேற்கிறோம், ' : 'Welcome, '}<span style={{ color: '#b0b698' }}>{candidateName}</span>
          </p>
        </div>

        <div style={{ height: '1px', backgroundColor: '#2a211a', marginBottom: '36px' }} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr',
          gap: '10px', marginBottom: '28px' }}>
          {[
            ['text', isTamil ? 'உரை ஒட்டு' : 'Paste Text'],
            ['image', isTamil ? 'படம் பதிவேற்று' : 'Upload Image'],
            ['pdf', isTamil ? 'PDF பதிவேற்று' : 'Upload PDF']
          ].map(([val, label]) => (
            <button key={val} onClick={() => { setMode(val); setFile(null); setError('') }}
              style={{
                padding: '13px', fontSize: '13px', fontWeight: '600',
                borderRadius: '10px',
                border: mode === val ? '1px solid #7e3e1a' : '1px solid #2e261f',
                backgroundColor: mode === val ? '#7e3e1a' : '#1f1a16',
                color: mode === val ? '#e8e0d4' : '#7a7060', cursor: 'pointer'
              }}>
              {label}
            </button>
          ))}
        </div>

        {mode === 'text' && (
          <textarea value={textInput} onChange={e => setTextInput(e.target.value)}
            placeholder={isTamil ? 'உங்கள் கேள்வித்தாளின் உரையை இங்கே ஒட்டவும்...' : 'Paste your question paper text here...'}
            style={{
              width: '100%', height: '220px', padding: '16px 18px',
              fontSize: '14px', lineHeight: '1.6', backgroundColor: '#1f1a16',
              color: '#e8e0d4', border: '1px solid #2e261f', borderRadius: '10px',
              outline: 'none', resize: 'none', fontFamily: 'inherit'
            }}
            onFocus={e => e.target.style.borderColor = '#8aa297'}
            onBlur={e => e.target.style.borderColor = '#2e261f'}
          />
        )}

        {(mode === 'image' || mode === 'pdf') && (
          <div onClick={() => document.getElementById('fileInput').click()}
            onDrop={e => { e.preventDefault(); setFile(e.dataTransfer.files[0]) }}
            onDragOver={e => e.preventDefault()}
            style={{
              border: `2px dashed ${file ? '#8aa297' : '#2e261f'}`,
              borderRadius: '12px', padding: '60px 40px', textAlign: 'center',
              cursor: 'pointer', backgroundColor: file ? '#1a1f1d' : '#1f1a16'
            }}>
            <input id="fileInput" type="file"
              accept={mode === 'pdf' ? '.pdf' : 'image/*'}
              style={{ display: 'none' }}
              onChange={e => setFile(e.target.files[0])} />
            {file
              ? <p style={{ color: '#8aa297', fontWeight: '600' }}>{file.name}</p>
              : <p style={{ color: '#4a3f35' }}>{isTamil ? 'கிளிக் செய்யவும் அல்லது இழுத்து விடவும்' : 'Click or drag to upload'}</p>
            }
          </div>
        )}

        {error && <p style={{ marginTop: '16px', fontSize: '13px',
          color: '#c0614a', textAlign: 'center' }}>{error}</p>}

        <div style={{ height: '1px', backgroundColor: '#2a211a', margin: '28px 0' }} />

        <button onClick={handleSubmit} disabled={loading || !canSubmit}
          style={{
            width: '100%', padding: '16px', fontSize: '15px', fontWeight: '600',
            borderRadius: '10px', border: 'none',
            backgroundColor: !canSubmit || loading ? '#2a211a' : '#7e3e1a',
            color: !canSubmit || loading ? '#4a3f35' : '#e8e0d4',
            cursor: !canSubmit || loading ? 'not-allowed' : 'pointer'
          }}>
          {loading
            ? (isTamil ? 'செயலாக்கப்படுகிறது...' : 'Processing...')
            : (isTamil ? 'கேள்வித்தாளை ஏற்று' : 'Load Question Paper')}
        </button>
      </div>
    </div>
  )
}