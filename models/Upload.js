const mongoose = require('mongoose');

// Upload Schema Definition
const uploadSchema = new mongoose.Schema({
  // Reference to the user who uploaded this folder
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true // Add index for faster queries
  },
  
  // Original folder name as provided by user
  originalName: {
    type: String,
    required: true,
    trim: true,
    maxlength: 255
  },
  
  // Server path where files are stored
  serverPath: {
    type: String,
    required: true
  },
  
  // Upload timestamp
  uploadDate: {
    type: Date,
    default: Date.now,
    index: true // Add index for sorting by date
  },
  
  // Processing status
  status: {
    type: String,
    enum: ['pending', 'processing', 'completed', 'error'],
    default: 'pending',
    index: true // Add index for filtering by status
  },
  
  // Path to the result file after processing
  resultPath: {
    type: String,
    default: null
  },
  
  // Additional metadata about the upload
  metadata: {
    // Number of files in the upload
    fileCount: {
      type: Number,
      default: 0
    },
    
    // Total size of all files in bytes
    totalSize: {
      type: Number,
      default: 0
    },
    
    // File types found in the upload
    fileTypes: [{
      extension: String,
      count: Number
    }],
    
    // Processing start time
    processingStarted: {
      type: Date,
      default: null
    },
    
    // Processing completion time
    processingCompleted: {
      type: Date,
      default: null
    },
    
    // Error message if processing failed
    errorMessage: {
      type: String,
      default: null
    },
    
    // Processing duration in milliseconds
    processingDuration: {
      type: Number,
      default: null
    }
  }
}, {
  // Add timestamps for createdAt and updatedAt
  timestamps: true,
  
  // Add version key for optimistic locking
  versionKey: '__v'
});

// Indexes for better query performance
uploadSchema.index({ userId: 1, uploadDate: -1 }); // For user's uploads sorted by date
uploadSchema.index({ status: 1, uploadDate: -1 }); // For processing queue
uploadSchema.index({ userId: 1, status: 1 }); // For user's uploads by status

// Virtual for processing duration in human-readable format
uploadSchema.virtual('processingDurationFormatted').get(function() {
  if (!this.metadata.processingDuration) return null;
  
  const duration = this.metadata.processingDuration;
  const seconds = Math.floor(duration / 1000);
  const minutes = Math.floor(seconds / 60);
  
  if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`;
  }
  return `${seconds}s`;
});

// Virtual for file size in human-readable format
uploadSchema.virtual('totalSizeFormatted').get(function() {
  const bytes = this.metadata.totalSize || 0;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  
  if (bytes === 0) return '0 B';
  
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  const size = (bytes / Math.pow(1024, i)).toFixed(1);
  
  return `${size} ${sizes[i]}`;
});

// Virtual for upload age in human-readable format
uploadSchema.virtual('uploadAge').get(function() {
  const now = new Date();
  const uploaded = this.uploadDate;
  const diffMs = now - uploaded;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);
  
  if (diffDays > 0) return `${diffDays} day${diffDays !== 1 ? 's' : ''} ago`;
  if (diffHours > 0) return `${diffHours} hour${diffHours !== 1 ? 's' : ''} ago`;
  if (diffMins > 0) return `${diffMins} minute${diffMins !== 1 ? 's' : ''} ago`;
  return 'Just now';
});

// Instance Methods

// Mark upload as processing
uploadSchema.methods.startProcessing = function() {
  this.status = 'processing';
  this.metadata.processingStarted = new Date();
  return this.save();
};

// Mark upload as completed
uploadSchema.methods.completeProcessing = function(resultPath) {
  const now = new Date();
  this.status = 'completed';
  this.resultPath = resultPath;
  this.metadata.processingCompleted = now;
  
  if (this.metadata.processingStarted) {
    this.metadata.processingDuration = now - this.metadata.processingStarted;
  }
  
  return this.save();
};

// Mark upload as error
uploadSchema.methods.markAsError = function(errorMessage) {
  this.status = 'error';
  this.metadata.errorMessage = errorMessage;
  
  if (this.metadata.processingStarted) {
    this.metadata.processingDuration = new Date() - this.metadata.processingStarted;
  }
  
  return this.save();
};

// Update file metadata
uploadSchema.methods.updateMetadata = function(fileCount, totalSize, fileTypes) {
  this.metadata.fileCount = fileCount;
  this.metadata.totalSize = totalSize;
  this.metadata.fileTypes = fileTypes;
  return this.save();
};

// Static Methods

// Find uploads by user
uploadSchema.statics.findByUser = function(userId, options = {}) {
  const query = this.find({ userId });
  
  // Apply filters if provided
  if (options.status) {
    query.where('status').equals(options.status);
  }
  
  // Apply sorting
  const sortBy = options.sortBy || 'uploadDate';
  const sortOrder = options.sortOrder || -1; // -1 for descending
  query.sort({ [sortBy]: sortOrder });
  
  // Apply pagination
  if (options.limit) {
    query.limit(options.limit);
  }
  if (options.skip) {
    query.skip(options.skip);
  }
  
  return query.populate('userId', 'email auth0Id');
};

// Find uploads ready for processing
uploadSchema.statics.findPendingProcessing = function(limit = 10) {
  return this.find({ status: 'pending' })
    .sort({ uploadDate: 1 }) // Process oldest first
    .limit(limit)
    .populate('userId', 'email auth0Id');
};

// Get user statistics
uploadSchema.statics.getUserStats = function(userId) {
  return this.aggregate([
    { $match: { userId: mongoose.Types.ObjectId(userId) } },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        totalSize: { $sum: '$metadata.totalSize' },
        totalFiles: { $sum: '$metadata.fileCount' }
      }
    }
  ]);
};

// Find uploads by date range
uploadSchema.statics.findByDateRange = function(startDate, endDate, userId = null) {
  const query = {
    uploadDate: {
      $gte: startDate,
      $lte: endDate
    }
  };
  
  if (userId) {
    query.userId = userId;
  }
  
  return this.find(query).sort({ uploadDate: -1 });
};

// Pre-save middleware
uploadSchema.pre('save', function(next) {
  // Ensure error message is cleared when status is not error
  if (this.status !== 'error') {
    this.metadata.errorMessage = null;
  }
  
  // Ensure processing timestamps are consistent
  if (this.status === 'pending') {
    this.metadata.processingStarted = null;
    this.metadata.processingCompleted = null;
    this.metadata.processingDuration = null;
  }
  
  next();
});

// Post-save middleware for logging
uploadSchema.post('save', function(doc) {
  console.log(`Upload ${doc._id} status updated to: ${doc.status}`);
});

// Transform output for JSON responses
uploadSchema.set('toJSON', {
  virtuals: true,
  transform: function(doc, ret) {
    // Remove sensitive server paths from client responses
    delete ret.serverPath;
    delete ret.__v;
    return ret;
  }
});

// Export the model
module.exports = mongoose.model('Upload', uploadSchema);