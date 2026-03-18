// CSV Expense Classifier - Frontend JavaScript
document.addEventListener('DOMContentLoaded', function() {
    // Authentication Elements
    const statusMessage = document.getElementById('status-message');
    const loginButton = document.getElementById('login-button');
    const profileButton = document.getElementById('profile-button');
    const logoutButton = document.getElementById('logout-button');
    
    // Upload Elements
    const welcomeSection = document.getElementById('welcome-section');
    const uploadSection = document.getElementById('upload-section');
    const resultsSection = document.getElementById('results-section');
    const dropArea = document.getElementById('drop-area');
    const csvInput = document.getElementById('csv-input');
    const uploadProgress = document.getElementById('upload-progress');
    const progressText = document.getElementById('progress-text');
    const progressBarFill = document.getElementById('progress-bar-fill');
    const resultsList = document.getElementById('results-list');
    
    // Check authentication status on page load
    checkAuthStatus();
    
    // Set up CSV upload functionality
    setupCSVUpload();
    
    // Set up drag and drop
    setupDragAndDrop();
    
    // Authentication status check
    function checkAuthStatus() {
        fetch('/api/auth/status')
            .then(response => response.json())
            .catch(error => {
                console.error('Auth check error:', error);
                return { isAuthenticated: false };
            })
            .then(data => {
                console.log('Auth status:', data);
                
                if (data.isAuthenticated) {
                    // User is authenticated
                    handleAuthenticatedUser(data.user);
                } else {
                    // User is not authenticated
                    handleUnauthenticatedUser();
                }
            })
            .catch(error => {
                console.error('Error checking authentication status:', error);
                handleUnauthenticatedUser();
            });
    }
    
    // Handle authenticated user UI
    function handleAuthenticatedUser(user) {
        const userName = user?.name || user?.email || 'User';
        
        // Update status message
        if (statusMessage) {
            statusMessage.textContent = `Welcome back, ${userName}! Upload CSV files to classify expenses.`;
            statusMessage.style.backgroundColor = '#d4edda';
            statusMessage.style.color = '#155724';
        }
        
        // Update button visibility
        if (loginButton) loginButton.classList.add('hidden');
        if (profileButton) profileButton.classList.remove('hidden');
        if (logoutButton) logoutButton.classList.remove('hidden');
        
        // Show upload and results sections
        if (welcomeSection) welcomeSection.classList.add('hidden');
        if (uploadSection) uploadSection.classList.remove('hidden');
        if (resultsSection) resultsSection.classList.remove('hidden');
        
        // Enable CSV upload
        enableCSVUpload();
        
        // Load user's previous uploads
        loadUserUploads();
    }
    
    // Handle unauthenticated user UI
    function handleUnauthenticatedUser() {
        // Update status message
        if (statusMessage) {
            statusMessage.textContent = 'Please sign in to access CSV expense classification';
            statusMessage.style.backgroundColor = '#f8d7da';
            statusMessage.style.color = '#721c24';
        }
        
        // Update button visibility
        if (loginButton) loginButton.classList.remove('hidden');
        if (profileButton) profileButton.classList.add('hidden');
        if (logoutButton) logoutButton.classList.add('hidden');
        
        // Show welcome section, hide others
        if (welcomeSection) welcomeSection.classList.remove('hidden');
        if (uploadSection) uploadSection.classList.add('hidden');
        if (resultsSection) resultsSection.classList.add('hidden');
        
        // Disable CSV upload
        disableCSVUpload();
    }
    
    // Enable CSV upload functionality
    function enableCSVUpload() {
        if (dropArea) {
            dropArea.style.pointerEvents = 'auto';
            dropArea.style.opacity = '1';
            
            // Remove overlay if it exists
            const overlay = document.querySelector('.auth-overlay');
            if (overlay) {
                overlay.remove();
            }
        }
        
        if (csvInput) {
            csvInput.disabled = false;
        }
    }
    
    // Disable CSV upload functionality
    function disableCSVUpload() {
        if (dropArea) {
            dropArea.style.pointerEvents = 'none';
            dropArea.style.opacity = '0.7';
            
            // Add overlay with login message if not already present
            if (!document.querySelector('.auth-overlay')) {
                const uploadContainer = uploadSection || dropArea?.parentElement;
                if (uploadContainer) {
                    uploadContainer.style.position = 'relative';
                    
                    const overlay = document.createElement('div');
                    overlay.className = 'auth-overlay';
                    overlay.style.cssText = `
                        position: absolute;
                        top: 0;
                        left: 0;
                        right: 0;
                        bottom: 0;
                        background-color: rgba(255, 255, 255, 0.9);
                        z-index: 10;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        border-radius: 16px;
                    `;
                    
                    overlay.innerHTML = `
                        <div style="text-align: center; padding: 20px; max-width: 80%;">
                            <i class="fas fa-lock" style="font-size: 36px; color: #28a745; margin-bottom: 15px;"></i>
                            <h3 style="margin-bottom: 10px;">Authentication Required</h3>
                            <p style="margin-bottom: 20px;">Please sign in to upload and classify expense CSV files</p>
                            <a href="/login" class="button" style="display: inline-block;">Sign In Now</a>
                        </div>
                    `;
                    
                    uploadContainer.appendChild(overlay);
                }
            }
        }
        
        if (csvInput) {
            csvInput.disabled = true;
        }
    }
    
    // Set up CSV upload functionality
    function setupCSVUpload() {
        if (csvInput) {
            csvInput.addEventListener('change', function() {
                if (this.files.length > 0) {
                    handleCSVUpload(this.files);
                }
            });
        }
    }
    
    // Set up drag and drop functionality
    function setupDragAndDrop() {
        if (!dropArea) return;
        
        // Prevent default drag behaviors
        ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
            dropArea.addEventListener(eventName, preventDefaults, false);
            document.body.addEventListener(eventName, preventDefaults, false);
        });
        
        function preventDefaults(e) {
            e.preventDefault();
            e.stopPropagation();
        }
        
        // Highlight drop area when item is dragged over it
        ['dragenter', 'dragover'].forEach(eventName => {
            dropArea.addEventListener(eventName, highlight, false);
        });
        
        ['dragleave', 'drop'].forEach(eventName => {
            dropArea.addEventListener(eventName, unhighlight, false);
        });
        
        function highlight() {
            dropArea.style.borderColor = '#28a745';
            dropArea.style.backgroundColor = 'rgba(40, 167, 69, 0.1)';
        }
        
        function unhighlight() {
            dropArea.style.borderColor = '#ddd';
            dropArea.style.backgroundColor = '#f8f9fa';
        }
        
        // Handle dropped files
        dropArea.addEventListener('drop', handleDrop, false);
        
        function handleDrop(e) {
            const dt = e.dataTransfer;
            const files = Array.from(dt.files).filter(file => 
                file.name.toLowerCase().endsWith('.csv')
            );
            
            if (files.length > 0) {
                handleCSVUpload(files);
            } else {
                alert('Please drop CSV files only.');
            }
        }
    }
    
    // Handle CSV upload
    function handleCSVUpload(files) {
        // Filter for CSV files only
        const csvFiles = Array.from(files).filter(file => 
            file.name.toLowerCase().endsWith('.csv')
        );
        
        if (csvFiles.length === 0) {
            alert('Please select CSV files only.');
            return;
        }
        
        console.log('Uploading', csvFiles.length, 'CSV files');
        
        const formData = new FormData();
        let uploadName = 'CSV Upload';
        
        // Create a meaningful name
        if (csvFiles.length === 1) {
            uploadName = csvFiles[0].name.replace('.csv', '');
        } else {
            uploadName = `CSV Upload (${csvFiles.length} files) - ${new Date().toLocaleDateString()}`;
        }
        
        // Add all CSV files to form data
        csvFiles.forEach(file => {
            formData.append('files', file);
        });
        
        formData.append('folderName', uploadName);
        
        // Show progress
        showUploadProgress(0);
        
        // Upload files
        fetch('/upload', {
            method: 'POST',
            body: formData
        })
        .then(response => response.json())
        .then(data => {
            hideUploadProgress();
            
            if (data.success) {
                alert(`CSV files uploaded successfully! ${csvFiles.length} file(s) ready for expense classification.`);
                loadUserUploads(); // Refresh the uploads list
                
                // Reset file input
                if (csvInput) csvInput.value = '';
            } else {
                alert('Upload failed: ' + (data.error || 'Unknown error'));
            }
        })
        .catch(error => {
            hideUploadProgress();
            console.error('Upload error:', error);
            alert('Upload failed. Please try again.');
        });
        
        // Simulate progress (since we don't have real upload progress)
        simulateUploadProgress();
    }
    
    // Show upload progress
    function showUploadProgress(percentage) {
        if (uploadProgress) {
            uploadProgress.classList.remove('hidden');
        }
        
        if (progressText) {
            progressText.textContent = Math.round(percentage) + '%';
        }
        
        if (progressBarFill) {
            progressBarFill.style.width = percentage + '%';
        }
    }
    
    // Hide upload progress
    function hideUploadProgress() {
        if (uploadProgress) {
            uploadProgress.classList.add('hidden');
        }
    }
    
    // Simulate upload progress
    function simulateUploadProgress() {
        let progress = 0;
        const interval = setInterval(() => {
            progress += Math.random() * 15;
            if (progress > 90) {
                progress = 90; // Stop at 90% until real completion
            }
            showUploadProgress(progress);
            
            if (progress >= 90) {
                clearInterval(interval);
            }
        }, 300);
    }
    
    // Load user's uploads
    function loadUserUploads() {
        fetch('/api/uploads')
            .then(response => response.json())
            .then(data => {
                if (!resultsList) return;
                
                resultsList.innerHTML = '';
                
                if (!data.uploads || data.uploads.length === 0) {
                    resultsList.innerHTML = `
                        <div class="no-uploads">
                            <i class="fas fa-file-csv" style="font-size: 48px; color: #ccc; margin-bottom: 15px;"></i>
                            <p>No CSV files processed yet. Upload your first expense CSV to get started!</p>
                        </div>
                    `;
                    return;
                }
                
                // Display each upload
                data.uploads.forEach(upload => {
                    const uploadItem = createUploadItem(upload);
                    resultsList.appendChild(uploadItem);
                });
            })
            .catch(error => {
                console.error('Error loading uploads:', error);
                if (resultsList) {
                    resultsList.innerHTML = `
                        <div class="error-message">
                            <i class="fas fa-exclamation-triangle" style="color: #dc3545; margin-bottom: 10px;"></i>
                            <p>Error loading uploads. Please refresh the page.</p>
                        </div>
                    `;
                }
            });
    }
    
    // Create upload item element
    function createUploadItem(upload) {
        const item = document.createElement('div');
        item.className = 'upload-item';
        item.style.cssText = `
            background-color: white;
            border: 1px solid #e4e7eb;
            border-radius: 8px;
            padding: 20px;
            margin-bottom: 15px;
            transition: all 0.3s ease;
        `;
        
        // Determine status info
        const statusInfo = getStatusInfo(upload.status);
        
        // Create buttons based on status
        let buttonsHTML = '';
        if (upload.status === 'completed') {
            buttonsHTML = `
                <a href="/download/${upload._id}" class="button success" style="background-color: #28a745; color: white; padding: 8px 16px; border-radius: 6px; text-decoration: none; display: inline-flex; align-items: center; gap: 8px;">
                    <i class="fas fa-download"></i> Download CSV Results
                </a>
            `;
        } else if (upload.status === 'pending') {
            buttonsHTML = `
                <button onclick="processUpload('${upload._id}')" class="button primary" style="background-color: #007bff; color: white; padding: 8px 16px; border-radius: 6px; border: none; cursor: pointer; display: inline-flex; align-items: center; gap: 8px;">
                    <i class="fas fa-play"></i> Classify Expenses
                </button>
            `;
        } else if (upload.status === 'processing') {
            buttonsHTML = `
                <button class="button disabled" disabled style="background-color: #6c757d; color: white; padding: 8px 16px; border-radius: 6px; border: none; cursor: not-allowed; display: inline-flex; align-items: center; gap: 8px;">
                    <i class="fas fa-spinner fa-spin"></i> Classifying...
                </button>
            `;
        } else if (upload.status === 'error') {
            buttonsHTML = `
                <button onclick="processUpload('${upload._id}')" class="button warning" style="background-color: #ffc107; color: #212529; padding: 8px 16px; border-radius: 6px; border: none; cursor: pointer; display: inline-flex; align-items: center; gap: 8px;">
                    <i class="fas fa-redo"></i> Retry Classification
                </button>
            `;
        }
        
        item.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <h3 style="margin: 0 0 10px 0; color: #212529; display: flex; align-items: center;">
                        <i class="fas fa-file-csv" style="color: #28a745; margin-right: 10px;"></i>
                        ${upload.originalName}
                    </h3>
                    <div style="display: flex; gap: 15px; font-size: 0.9rem; color: #6c757d; flex-wrap: wrap;">
                        <span style="display: flex; align-items: center;">
                            <i class="fas fa-calendar" style="margin-right: 5px;"></i>
                            ${new Date(upload.uploadDate).toLocaleString()}
                        </span>
                        <span class="upload-status ${upload.status}" style="padding: 4px 12px; border-radius: 20px; font-size: 0.8rem; font-weight: 500; background-color: ${getStatusColor(upload.status)}; color: ${getStatusTextColor(upload.status)};">
                            <i class="${statusInfo.icon}" style="margin-right: 5px;"></i>
                            ${statusInfo.text}
                        </span>
                    </div>
                </div>
                <div>
                    ${buttonsHTML}
                </div>
            </div>
        `;
        
        return item;
    }
    
    // Get status information
    function getStatusInfo(status) {
        const statusMap = {
            'pending': { icon: 'fas fa-clock', text: 'Ready to Classify' },
            'processing': { icon: 'fas fa-spinner fa-spin', text: 'Classifying Expenses...' },
            'completed': { icon: 'fas fa-check-circle', text: 'Classification Complete' },
            'error': { icon: 'fas fa-exclamation-circle', text: 'Classification Error' }
        };
        
        return statusMap[status] || { icon: 'fas fa-question-circle', text: 'Unknown Status' };
    }
    
    // Get status background color
    function getStatusColor(status) {
        const colorMap = {
            'pending': 'rgba(255, 193, 7, 0.1)',
            'processing': 'rgba(23, 162, 184, 0.1)',
            'completed': 'rgba(40, 167, 69, 0.1)',
            'error': 'rgba(220, 53, 69, 0.1)'
        };
        return colorMap[status] || 'rgba(108, 117, 125, 0.1)';
    }
    
    // Get status text color
    function getStatusTextColor(status) {
        const colorMap = {
            'pending': '#856404',
            'processing': '#0c5460',
            'completed': '#155724',
            'error': '#721c24'
        };
        return colorMap[status] || '#6c757d';
    }
    
    // Process upload function (exposed globally)
    window.processUpload = function(uploadId) {
        // Show processing indicator
        const uploadItem = document.querySelector(`[onclick="processUpload('${uploadId}')"]`);
        if (uploadItem) {
            uploadItem.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Starting Classification...';
            uploadItem.disabled = true;
        }
        
        fetch(`/api/process/${uploadId}`, {
            method: 'POST'
        })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                alert('CSV expense classification started! This may take a few minutes to analyze your transactions with AI.');
                loadUserUploads(); // Refresh the list to show processing status
            } else {
                alert('Failed to start classification: ' + (data.error || 'Unknown error'));
                // Reset button
                if (uploadItem) {
                    uploadItem.innerHTML = '<i class="fas fa-play"></i> Classify Expenses';
                    uploadItem.disabled = false;
                }
            }
        })
        .catch(error => {
            console.error('Process error:', error);
            alert('Failed to start expense classification. Please try again.');
            // Reset button
            if (uploadItem) {
                uploadItem.innerHTML = '<i class="fas fa-play"></i> Classify Expenses';
                uploadItem.disabled = false;
            }
        });
    };
    
    // Auto-refresh uploads every 30 seconds to check for processing updates
    setInterval(() => {
        // Only refresh if user is authenticated and results section is visible
        if (resultsSection && !resultsSection.classList.contains('hidden')) {
            loadUserUploads();
        }
    }, 30000); // 30 seconds
    
    // Add some visual feedback for better UX
    document.addEventListener('click', function(e) {
        if (e.target.classList.contains('button')) {
            e.target.style.transform = 'scale(0.95)';
            setTimeout(() => {
                e.target.style.transform = 'scale(1)';
            }, 150);
        }
    });
    
    // Console log for debugging
    console.log('CSV Expense Classifier App initialized');
    console.log('Upload section:', uploadSection ? 'Found' : 'Not found');
    console.log('Drop area:', dropArea ? 'Found' : 'Not found');
    console.log('CSV input:', csvInput ? 'Found' : 'Not found');
});