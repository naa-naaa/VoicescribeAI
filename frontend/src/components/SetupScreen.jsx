import { useState } from 'react'
import { useExamStore } from '../store/examStore'
 
export default function SetupScreen({ onDone }) {
  const setSetup = useExamStore(s => s.setSetup)
  const [form, setForm] = useState({
    candidateName: '',
    examName: '',
    language: 'en',
    voiceSpeed: 1
  })
 
  const handleSubmit = (e) => {
    e.preventDefault()
    if (!form.candidateName.trim()) return
    setSetup(form)
    onDone()
  }
 
  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: '#151210',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '40px 24px',
      fontFamily: "'Inter', system-ui, sans-serif"
    }}>
      <div style={{ width: '100%', maxWidth: '520px' }}>
 
        {/* Top label */}
        <div style={{ textAlign: 'center', marginBottom: '40px' }}>
          <span style={{
            display: 'inline-block',
            fontSize: '10px',
            fontWeight: '700',
            letterSpacing: '0.18em',
            textTransform: 'uppercase',
            color: '#8aa297',
            backgroundColor: '#1f1a16',
            border: '1px solid #2e261f',
            borderRadius: '20px',
            padding: '5px 14px',
            marginBottom: '20px'
          }}>
            ARIA — Examination Scribe System
          </span>
 
          <h1 style={{
            fontSize: '42px',
            fontWeight: '700',
            letterSpacing: '-0.02em',
            color: '#e8e0d4',
            lineHeight: '1.1',
            marginBottom: '12px'
          }}>
            VoiceScribe-AI
          </h1>
 
          <p style={{
            fontSize: '15px',
            color: '#7a7060',
            lineHeight: '1.6',
            maxWidth: '380px',
            margin: '0 auto'
          }}>
            Accessible examination assistance for visually impaired candidates
          </p>
        </div>
 
        {/* Divider */}
        <div style={{
          height: '1px',
          backgroundColor: '#2a211a',
          marginBottom: '36px'
        }} />
 
        {/* Form */}
        <form onSubmit={handleSubmit}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
 
            {/* Candidate Name */}
            <div>
              <label style={{
                display: 'block',
                fontSize: '12px',
                fontWeight: '600',
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: '#9a9473',
                marginBottom: '10px'
              }}>
                Candidate Name
              </label>
              <input
                type="text"
                value={form.candidateName}
                onChange={e => setForm(f => ({ ...f, candidateName: e.target.value }))}
                placeholder="Enter your full name"
                aria-label="Candidate name"
                required
                style={{
                  width: '100%',
                  padding: '14px 18px',
                  fontSize: '15px',
                  backgroundColor: '#1f1a16',
                  color: '#e8e0d4',
                  border: '1px solid #2e261f',
                  borderRadius: '10px',
                  outline: 'none',
                  caretColor: '#8aa297',
                  transition: 'border-color 0.2s'
                }}
                onFocus={e => e.target.style.borderColor = '#8aa297'}
                onBlur={e => e.target.style.borderColor = '#2e261f'}
              />
            </div>
 
            {/* Exam Name */}
            <div>
              <label style={{
                display: 'block',
                fontSize: '12px',
                fontWeight: '600',
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: '#9a9473',
                marginBottom: '10px'
              }}>
                Examination Name
              </label>
              <input
                type="text"
                value={form.examName}
                onChange={e => setForm(f => ({ ...f, examName: e.target.value }))}
                placeholder="e.g. Class 12 Physics Board Exam"
                aria-label="Examination name"
                style={{
                  width: '100%',
                  padding: '14px 18px',
                  fontSize: '15px',
                  backgroundColor: '#1f1a16',
                  color: '#e8e0d4',
                  border: '1px solid #2e261f',
                  borderRadius: '10px',
                  outline: 'none',
                  caretColor: '#8aa297',
                  transition: 'border-color 0.2s'
                }}
                onFocus={e => e.target.style.borderColor = '#8aa297'}
                onBlur={e => e.target.style.borderColor = '#2e261f'}
              />
            </div>
 
            {/* Language */}
            <div>
              <label style={{
                display: 'block',
                fontSize: '12px',
                fontWeight: '600',
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: '#9a9473',
                marginBottom: '10px'
              }}>
                Answer Language
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                {[['en', 'English'], ['ta', 'Tamil']].map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setForm(f => ({ ...f, language: val }))}
                    aria-pressed={form.language === val}
                    style={{
                      padding: '13px',
                      fontSize: '14px',
                      fontWeight: '600',
                      borderRadius: '10px',
                      border: form.language === val
                        ? '1px solid #7e3e1a'
                        : '1px solid #2e261f',
                      backgroundColor: form.language === val ? '#7e3e1a' : '#1f1a16',
                      color: form.language === val ? '#e8e0d4' : '#7a7060',
                      cursor: 'pointer',
                      transition: 'all 0.15s'
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
 
            {/* Speed */}
            <div>
              <label style={{
                display: 'block',
                fontSize: '12px',
                fontWeight: '600',
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                color: '#9a9473',
                marginBottom: '10px'
              }}>
                ARIA Reading Speed
              </label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                {[[0.75, 'Slow'], [1, 'Normal'], [1.25, 'Fast']].map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setForm(f => ({ ...f, voiceSpeed: val }))}
                    aria-pressed={form.voiceSpeed === val}
                    style={{
                      padding: '13px',
                      fontSize: '14px',
                      fontWeight: '600',
                      borderRadius: '10px',
                      border: form.voiceSpeed === val
                        ? '1px solid #7e3e1a'
                        : '1px solid #2e261f',
                      backgroundColor: form.voiceSpeed === val ? '#7e3e1a' : '#1f1a16',
                      color: form.voiceSpeed === val ? '#e8e0d4' : '#7a7060',
                      cursor: 'pointer',
                      transition: 'all 0.15s'
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
 
            {/* Submit */}
            <button
              type="submit"
              style={{
                width: '100%',
                padding: '16px',
                fontSize: '15px',
                fontWeight: '600',
                letterSpacing: '0.03em',
                borderRadius: '10px',
                border: 'none',
                backgroundColor: '#7e3e1a',
                color: '#e8e0d4',
                cursor: 'pointer',
                marginTop: '4px',
                transition: 'background-color 0.15s'
              }}
              onMouseEnter={e => e.target.style.backgroundColor = '#6a3315'}
              onMouseLeave={e => e.target.style.backgroundColor = '#7e3e1a'}
            >
              Continue to Upload
            </button>
 
          </div>
        </form>
      </div>
    </div>
  )
}
