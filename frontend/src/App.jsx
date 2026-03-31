import { useState } from 'react'
import SetupScreen from './components/SetupScreen'
import UploadScreen from './components/UploadScreen'
import ExamSession from './components/ExamSession'
import { useExamStore } from './store/examStore'

function App() {
  const [screen, setScreen] = useState('setup')
  const startSession = useExamStore(s => s.startSession)

  return (
    <div>
      {screen === 'setup' && <SetupScreen onDone={() => setScreen('upload')} />}
      {screen === 'upload' && <UploadScreen onDone={() => setScreen('exam')} />}
      {screen === 'exam' && <ExamSession onComplete={() => setScreen('done')} />}
      {screen === 'done' && (
        <div style={{
          minHeight: '100vh', backgroundColor: '#151210',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontFamily: 'Inter, system-ui'
        }}>
          <div style={{ textAlign: 'center' }}>
            <h2 style={{ fontSize: '32px', color: '#e8e0d4', marginBottom: '12px' }}>
              Examination Complete
            </h2>
            <p style={{ color: '#7a7060' }}>Your answers have been exported.</p>
          </div>
        </div>
      )}
    </div>
  )
}

export default App