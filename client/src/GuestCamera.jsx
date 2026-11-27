import { useState, useRef, useCallback, useEffect } from "react";
import Webcam from "react-webcam";

const T = {
  gold: '#0057b3',
  goldDim: '#e3edf7',
  surface: '#ffffff',
  border: '#d6e2ef',
  crimson: '#b22234',
  green: '#0d7a3e',
  muted: '#6a8ca8',
  background: '#f0f5fa',
  sub: '#2c5775',
  font: "'Inter', -apple-system, sans-serif",
};

const inp = { background: T.surface, border: `1px solid ${T.border}`, color: T.text, padding: "10px 14px", borderRadius: 8, fontSize: 13, outline: "none", fontFamily: T.font, width: "100%", boxSizing: "border-box" };
const goldBtn = { background: T.gold, border: "none", color: "#000", padding: "9px 20px", borderRadius: 8, fontSize: 13, fontWeight: 800, cursor: "pointer", letterSpacing: ".3" };
const ghostBtn = { background: T.surface, border: `1px solid ${T.border}`, color: T.sub, padding: "9px 20px", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" };
const linkBtn = { background: "none", border: "none", color: T.muted, cursor: "pointer", fontSize: 13, padding: "4px 0" };

export function GuestCamera({ onRegister, onBack, loading }) {
  const [isCameraReady, setIsCameraReady] = useState(false);
  const [image, setImage] = useState(null);
  const [guestName, setGuestName] = useState("");
  const [isCapturing, setIsCapturing] = useState(false);
  const [error, setError] = useState(null);
  const [cameraFacing, setCameraFacing] = useState('user'); // 'user' for front, 'environment' for back
  const webcamRef = useRef(null);
  const captureTimeoutRef = useRef(null);
  const mountedRef = useRef(true);

  // Cleanup on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (captureTimeoutRef.current) {
        clearTimeout(captureTimeoutRef.current);
      }
    };
  }, []);

  // Auto-capture after camera is ready
  useEffect(() => {
    if (isCameraReady && !image && !isCapturing && !loading) {
      setIsCapturing(true);
      setError(null);
      
      // Longer delay for phones to focus (2.5 seconds)
      captureTimeoutRef.current = setTimeout(() => {
        if (mountedRef.current) {
          capture();
        }
      }, 2500);
    }
    return () => {
      if (captureTimeoutRef.current) {
        clearTimeout(captureTimeoutRef.current);
      }
    };
  }, [isCameraReady]);

  const capture = useCallback(() => {
    if (!webcamRef.current || !mountedRef.current) return;
    
    try {
      const imageSrc = webcamRef.current.getScreenshot();
      if (imageSrc) {
        setImage(imageSrc);
        setIsCapturing(false);
        // Auto-register after capture with a slight delay
        setTimeout(() => {
          if (mountedRef.current) {
            onRegister(imageSrc, guestName);
          }
        }, 800);
      } else {
        // If capture failed, retry
        setError("Capture failed. Please try again.");
        setIsCapturing(false);
        setImage(null);
      }
    } catch (err) {
      setError("Camera error: " + err.message);
      setIsCapturing(false);
    }
  }, [webcamRef, onRegister, guestName]);

  const retake = () => {
    setImage(null);
    setIsCapturing(false);
    setError(null);
    // Reset camera state
    if (captureTimeoutRef.current) {
      clearTimeout(captureTimeoutRef.current);
    }
    // Re-trigger auto-capture
    setTimeout(() => {
      if (isCameraReady && mountedRef.current) {
        setIsCapturing(true);
        captureTimeoutRef.current = setTimeout(() => {
          if (mountedRef.current) {
            capture();
          }
        }, 2500);
      }
    }, 500);
  };

  const toggleCamera = () => {
    setCameraFacing(prev => prev === 'user' ? 'environment' : 'user');
    // Reset camera by remounting
    setIsCameraReady(false);
    setImage(null);
    setIsCapturing(false);
    setError(null);
    // The Webcam component will reinitialize with new facingMode
  };

  // Manual capture button (fallback for when auto-capture fails)
  const manualCapture = () => {
    if (isCameraReady && !image && !loading) {
      setError(null);
      capture();
    }
  };

  return (
    <div style={{ textAlign: "center", padding: "20px 16px 24px", maxWidth: 440, margin: "0 auto" }}>
      <button onClick={onBack} style={{ ...linkBtn, marginBottom: 10, fontWeight: 700 }}>← Back to Scanner</button>
      
      <div style={{ 
        background: 'linear-gradient(180deg, rgba(255,255,255,0.98), rgba(244,249,255,0.98))', 
        border: `1px solid ${T.border}`, 
        borderRadius: 18, 
        padding: 20,
        marginTop: 8,
        boxShadow: "0 16px 36px rgba(18, 32, 51, 0.06)"
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <span style={{ fontSize: 28 }}>📸</span>
          <h3 style={{ fontSize: 18, fontWeight: 800, margin: 0 }}>Guest Voting</h3>
        </div>
        <div style={{ fontSize: 13, color: T.muted, marginBottom: 16 }}>
          {image ? "✅ Photo captured! Registering..." : error ? "⚠️ " + error : "📷 Auto-capturing photo for identification"}
        </div>

        {!image && (
          <>
            <div style={{ marginBottom: 12 }}>
              <input
                value={guestName}
                onChange={e => setGuestName(e.target.value)}
                placeholder="Your name (optional)"
                style={{...inp}}
              />
            </div>
            <div style={{ display: "flex", gap: 10, marginBottom: 12, justifyContent: "center" }}>
              <button 
                onClick={toggleCamera} 
                style={{...ghostBtn, padding: "6px 14px", fontSize: 12, borderRadius: 10}}
                disabled={loading || !!image}
              >
                {cameraFacing === 'user' ? '📱 Front Camera' : '📱 Back Camera'}
              </button>
              <button 
                onClick={manualCapture} 
                style={{...goldBtn, padding: "6px 14px", fontSize: 12, borderRadius: 10}}
                disabled={!isCameraReady || loading || !!image || isCapturing}
              >
                {isCapturing ? '⏳ Capturing...' : '📸 Capture Now'}
              </button>
            </div>
          </>
        )}

        <div style={{ 
          background: '#000', 
          borderRadius: 16, 
          overflow: "hidden",
          aspectRatio: "4/5",
          width: "100%",
          maxWidth: 340,
          margin: "0 auto",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
          border: "1px solid rgba(255,255,255,0.08)",
          boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.04)"
        }}>
          {image ? (
            <img src={image} alt="Captured" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          ) : (
            <Webcam
              audio={false}
              ref={webcamRef}
              screenshotFormat="image/jpeg"
              screenshotQuality={0.7}
              videoConstraints={{
                facingMode: cameraFacing,
                width: { ideal: 640 },
                height: { ideal: 480 }
              }}
              onUserMedia={() => {
                if (mountedRef.current) {
                  setIsCameraReady(true);
                  setError(null);
                }
              }}
              onUserMediaError={(err) => {
                setError("Camera access denied. Please allow camera permissions.");
                setIsCameraReady(false);
              }}
              style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "center center" }}
            />
          )}
          
          {/* Loading overlay */}
          {loading && (
            <div style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(0,0,0,0.6)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#fff",
              fontSize: 16,
              fontWeight: 700,
              zIndex: 10
            }}>
              <div style={{ textAlign: "center" }}>
                <div style={{ 
                  width: 40, 
                  height: 40, 
                  border: `3px solid ${T.border}`,
                  borderTop: `3px solid ${T.gold}`,
                  borderRadius: "50%",
                  animation: "spin 1s linear infinite",
                  margin: "0 auto 12px"
                }} />
                Registering...
              </div>
            </div>
          )}
          
          {/* Camera status overlay */}
          {!image && !loading && !isCameraReady && (
            <div style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(0,0,0,0.7)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "#fff",
              fontSize: 14,
              zIndex: 5
            }}>
              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: 40, marginBottom: 12 }}>📷</div>
                <div>Initializing camera...</div>
                <div style={{ fontSize: 12, color: T.muted, marginTop: 8 }}>
                  Please allow camera access when prompted
                </div>
              </div>
            </div>
          )}
          
          {/* Countdown overlay */}
          {!image && !loading && isCameraReady && isCapturing && (
            <div style={{
              position: "absolute",
              top: 10,
              right: 10,
              background: "rgba(0,0,0,0.6)",
              color: "#fff",
              padding: "4px 12px",
              borderRadius: 20,
              fontSize: 13,
              fontWeight: 700,
              zIndex: 5
            }}>
              ⏳ Capturing...
            </div>
          )}
        </div>

        <div style={{ marginTop: 16, display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
          {image ? (
            <button onClick={retake} style={{...ghostBtn}} disabled={loading}>📷 Retake Photo</button>
          ) : (
            <div style={{ fontSize: 13, color: T.muted }}>
              {isCapturing ? "⏳ Capturing in 2.5s..." : "📷 Camera ready"}
            </div>
          )}
        </div>

        {error && !image && (
          <div style={{ marginTop: 12, fontSize: 13, color: T.crimson, background: T.crimsonDim, padding: "8px 12px", borderRadius: 6 }}>
            ⚠️ {error}
          </div>
        )}

        <div style={{ marginTop: 12, fontSize: 12, color: T.muted }}>
          {!image && !loading && isCameraReady && "Camera will auto-capture in 2.5 seconds"}
          {!image && !loading && !isCameraReady && "Allow camera access to continue"}
          {image && !loading && "Click 'Retake' if you're not satisfied"}
        </div>
      </div>
    </div>
  );
}