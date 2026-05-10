// DOM Elements
const startBtn = document.getElementById('start-btn');
const stopBtn = document.getElementById('stop-btn');
const previewVideo = document.getElementById('preview-video');
const placeholderOverlay = document.getElementById('placeholder-overlay');
const statusBadge = document.getElementById('status-badge');
const micToggle = document.getElementById('mic-toggle');
const recordingsGrid = document.getElementById('recordings-grid');

// Modal Elements
const instructionModal = document.getElementById('instruction-modal');
const cancelModalBtn = document.getElementById('cancel-modal-btn');
const proceedBtn = document.getElementById('proceed-btn');

// State
let mediaRecorder;
let recordedChunks = [];
let combinedStream;
let audioContext;

// IndexedDB Setup
const DB_NAME = 'LaceaVerzosaRecorderDB';
const DB_VERSION = 1;
const STORE_NAME = 'recordings';

let db;

function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = (event) => {
            console.error('IndexedDB error:', event.target.error);
            reject(event.target.error);
        };

        request.onsuccess = (event) => {
            db = event.target.result;
            loadRecordings();
            resolve(db);
        };

        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
            }
        };
    });
}

initDB();

// Utility to format date
function formatDate(date) {
    return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    }).format(date);
}

// Format bytes
function formatBytes(bytes, decimals = 2) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const dm = decimals < 0 ? 0 : decimals;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

// Start Recording functionality
startBtn.addEventListener('click', () => {
    // Show instruction modal before asking for permissions
    instructionModal.classList.remove('hidden');
});

cancelModalBtn.addEventListener('click', () => {
    instructionModal.classList.add('hidden');
});

proceedBtn.addEventListener('click', async () => {
    instructionModal.classList.add('hidden');
    await startRecordingFlow();
});

async function startRecordingFlow() {
    try {
        recordedChunks = [];
        
        // 1. Get Screen + System Audio
        const screenStream = await navigator.mediaDevices.getDisplayMedia({
            video: {
                width: { ideal: 1920 },
                height: { ideal: 1080 },
                frameRate: { ideal: 30 }
            },
            audio: {
                systemAudio: "include", // Explicitly request system audio inclusion
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false
            }
        });

        const tracks = [...screenStream.getVideoTracks()];
        audioContext = new AudioContext();
        const dest = audioContext.createMediaStreamDestination();
        
        let hasSystemAudio = false;

        // Route system audio if present
        if (screenStream.getAudioTracks().length > 0) {
            hasSystemAudio = true;
            const screenAudioSource = audioContext.createMediaStreamSource(new MediaStream(screenStream.getAudioTracks()));
            screenAudioSource.connect(dest);
        } else {
            console.warn("No system audio captured. User might not have checked the 'Share audio' box.");
        }

        // 2. Get Mic Audio (if enabled)
        if (micToggle.checked) {
            try {
                const micStream = await navigator.mediaDevices.getUserMedia({
                    audio: {
                        echoCancellation: true,
                        noiseSuppression: true,
                        sampleRate: 44100
                    }
                });
                
                if (micStream.getAudioTracks().length > 0) {
                    const micAudioSource = audioContext.createMediaStreamSource(micStream);
                    micAudioSource.connect(dest);
                    
                    // Keep mic stream alive to stop it later
                    screenStream.addEventListener('inactive', () => {
                        micStream.getTracks().forEach(t => t.stop());
                    });
                }
            } catch (err) {
                console.error("Microphone access denied or failed:", err);
                alert("Microphone access failed. Recording will proceed without mic audio.");
            }
        }

        // Combine video and mixed audio
        if (dest.stream.getAudioTracks().length > 0) {
            tracks.push(...dest.stream.getAudioTracks());
        }

        combinedStream = new MediaStream(tracks);

        // UI Updates
        previewVideo.srcObject = combinedStream;
        placeholderOverlay.classList.add('hidden');
        startBtn.classList.add('hidden');
        stopBtn.classList.remove('hidden');
        statusBadge.innerHTML = '<span style="color: #ef4444;">●</span> Recording...';
        statusBadge.classList.add('recording');

        // Setup MediaRecorder
        // Prefer webm with vp9, fallback to vp8, then mp4
        const mimeTypes = [
            'video/webm;codecs=vp9,opus',
            'video/webm;codecs=vp8,opus',
            'video/webm',
            'video/mp4'
        ];
        
        let selectedMimeType = '';
        for (let type of mimeTypes) {
            if (MediaRecorder.isTypeSupported(type)) {
                selectedMimeType = type;
                break;
            }
        }

        mediaRecorder = new MediaRecorder(combinedStream, {
            mimeType: selectedMimeType,
            videoBitsPerSecond: 3000000 // 3 Mbps
        });

        mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) {
                recordedChunks.push(e.data);
            }
        };

        mediaRecorder.onstop = async () => {
            const blob = new Blob(recordedChunks, { type: selectedMimeType });
            await saveRecording(blob);
            resetUI();
        };

        // If user clicks "Stop sharing" on the browser native bar
        combinedStream.getVideoTracks()[0].onended = () => {
            if (mediaRecorder.state !== 'inactive') {
                mediaRecorder.stop();
            }
        };

        mediaRecorder.start(1000); // collect data every second

    } catch (err) {
        console.error("Error starting recording:", err);
        if (err.name !== "NotAllowedError") {
            alert("Error starting recording: " + err.message);
        }
    }
}

// Stop Recording
stopBtn.addEventListener('click', () => {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
    }
    
    if (combinedStream) {
        combinedStream.getTracks().forEach(track => track.stop());
    }

    if (audioContext && audioContext.state !== 'closed') {
        audioContext.close();
    }
});

function resetUI() {
    startBtn.classList.remove('hidden');
    stopBtn.classList.add('hidden');
    previewVideo.srcObject = null;
    placeholderOverlay.classList.remove('hidden');
    statusBadge.innerHTML = 'Idle';
    statusBadge.classList.remove('recording');
}

// DB Operations
async function saveRecording(blob) {
    if (!db) return;
    
    const timestamp = new Date();
    const recordingData = {
        blob: blob,
        timestamp: timestamp,
        size: blob.size,
        type: blob.type,
        title: `Recording - ${formatDate(timestamp)}`
    };

    const transaction = db.transaction([STORE_NAME], 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    
    return new Promise((resolve, reject) => {
        const request = store.add(recordingData);
        request.onsuccess = () => {
            loadRecordings();
            resolve();
        };
        request.onerror = () => reject(request.error);
    });
}

function loadRecordings() {
    if (!db) return;

    const transaction = db.transaction([STORE_NAME], 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.getAll();

    request.onsuccess = () => {
        const recordings = request.result;
        // Sort newest first
        recordings.sort((a, b) => b.timestamp - a.timestamp);
        renderRecordings(recordings);
    };
}

function deleteRecording(id) {
    if (!db) return;
    
    if (!confirm('Are you sure you want to delete this recording?')) return;

    const transaction = db.transaction([STORE_NAME], 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.delete(id);

    request.onsuccess = () => {
        loadRecordings();
    };
}

function renderRecordings(recordings) {
    recordingsGrid.innerHTML = '';

    if (recordings.length === 0) {
        recordingsGrid.innerHTML = `
            <div class="empty-state">
                <p>No recordings yet. Click 'Start Recording' to capture your first video.</p>
            </div>
        `;
        return;
    }

    recordings.forEach(rec => {
        const url = URL.createObjectURL(rec.blob);
        
        const card = document.createElement('div');
        card.className = 'recording-card';
        
        card.innerHTML = `
            <div class="recording-video-wrapper">
                <video src="${url}" controls preload="metadata"></video>
            </div>
            <div class="recording-info">
                <h3 class="recording-title">${rec.title}</h3>
                <div class="recording-meta">
                    <span>${formatDate(rec.timestamp)}</span>
                    <span>${formatBytes(rec.size)}</span>
                </div>
                <div class="recording-actions">
                    <button class="btn btn-small download-btn">Download</button>
                    <button class="btn btn-small delete delete-btn">Delete</button>
                </div>
            </div>
        `;

        // Handle Download
        const downloadBtn = card.querySelector('.download-btn');
        downloadBtn.addEventListener('click', () => {
            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = url;
            
            // Determine extension based on mime type
            let ext = '.webm';
            if (rec.type.includes('mp4')) ext = '.mp4';
            
            a.download = `${rec.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()}${ext}`;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
                document.body.removeChild(a);
                // Note: we don't revokeObjectURL here because the video element might still be using it
            }, 100);
        });

        // Handle Delete
        const deleteBtn = card.querySelector('.delete-btn');
        deleteBtn.addEventListener('click', () => {
            deleteRecording(rec.id);
            URL.revokeObjectURL(url);
        });

        recordingsGrid.appendChild(card);
    });
}

// --- Dynamic Fireflies Background ---
function initFireflies() {
    const container = document.getElementById('fireflies-container');
    if (!container) return;

    const fireflyCount = 30; // Number of fireflies

    for (let i = 0; i < fireflyCount; i++) {
        createFirefly(container);
    }
}

function createFirefly(container) {
    const firefly = document.createElement('div');
    firefly.classList.add('firefly');
    
    // Randomize properties
    const size = Math.random() * 3 + 1; // 1px to 4px
    const startX = Math.random() * 100; // 0vw to 100vw
    const startY = Math.random() * 100 + 100; // Start slightly below screen or at bottom
    
    // Animation duration and delay
    const duration = Math.random() * 10 + 10; // 10s to 20s
    const delay = Math.random() * 10; // 0s to 10s delay

    firefly.style.width = `${size}px`;
    firefly.style.height = `${size}px`;
    firefly.style.left = `${startX}vw`;
    firefly.style.top = `${startY}vh`;
    
    firefly.style.animationDuration = `${duration}s`;
    firefly.style.animationDelay = `${delay}s`;

    container.appendChild(firefly);

    // Recreate firefly after its animation ends
    setTimeout(() => {
        firefly.remove();
        createFirefly(container);
    }, (duration + delay) * 1000);
}

// Initialize fireflies when DOM is ready
document.addEventListener('DOMContentLoaded', initFireflies);
