const mongoose = require('mongoose');

// User Schema Definition
const userSchema = new mongoose.Schema({
  // Auth0 user identifier (required and unique)
  auth0Id: {
    type: String,
    required: true,
    unique: true,
    index: true,
    trim: true
  },
  
  // User's email address
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    match: [/^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/, 'Please enter a valid email'],
    index: true
  },
  
  // User's display name
  name: {
    type: String,
    trim: true,
    maxlength: 100
  },
  
  // User's nickname (from Auth0)
  nickname: {
    type: String,
    trim: true,
    maxlength: 50
  },
  
  // Profile picture URL
  picture: {
    type: String,
    trim: true
  },
  
  // Email verification status
  emailVerified: {
    type: Boolean,
    default: false
  },
  
  // User preferences
  preferences: {
    // Notification settings
    notifications: {
      email: {
        type: Boolean,
        default: true
      },
      processingComplete: {
        type: Boolean,
        default: true
      },
      weeklyDigest: {
        type: Boolean,
        default: false
      }
    },
    
    // UI preferences
    theme: {
      type: String,
      enum: ['light', 'dark', 'auto'],
      default: 'light'
    },
    
    // Language preference
    language: {
      type: String,
      default: 'en',
      lowercase: true
    },
    
    // Timezone
    timezone: {
      type: String,
      default: 'UTC'
    }
  },
  
  // User plan and limits
  plan: {
    type: {
      type: String,
      enum: ['free', 'pro', 'enterprise'],
      default: 'free'
    },
    
    // Monthly usage limits
    limits: {
      // Maximum documents per month
      monthlyDocuments: {
        type: Number,
        default: 100 // Free plan limit
      },
      
      // Maximum file size per upload (in bytes)
      maxFileSize: {
        type: Number,
        default: 50 * 1024 * 1024 // 50MB for free plan
      },
      
      // Maximum total storage (in bytes)
      maxStorage: {
        type: Number,
        default: 1024 * 1024 * 1024 // 1GB for free plan
      }
    },
    
    // Plan start and end dates
    planStartDate: {
      type: Date,
      default: Date.now
    },
    
    planEndDate: {
      type: Date,
      default: null // null for free plan
    }
  },
  
  // Usage statistics
  usage: {
    // Current month usage
    currentMonth: {
      documentsProcessed: {
        type: Number,
        default: 0
      },
      
      storageUsed: {
        type: Number,
        default: 0
      },
      
      processingTime: {
        type: Number,
        default: 0 // in milliseconds
      },
      
      // Reset date for monthly usage
      lastReset: {
        type: Date,
        default: Date.now
      }
    },
    
    // All-time statistics
    lifetime: {
      totalDocuments: {
        type: Number,
        default: 0
      },
      
      totalProcessingTime: {
        type: Number,
        default: 0
      },
      
      totalUploads: {
        type: Number,
        default: 0
      }
    }
  },
  
  // Account status
  status: {
    type: String,
    enum: ['active', 'suspended', 'deleted'],
    default: 'active'
  },
  
  // Last login information
  lastLogin: {
    type: Date,
    default: null
  },
  
  // Account metadata
  metadata: {
    // Registration source
    registrationSource: {
      type: String,
      enum: ['web', 'api', 'admin'],
      default: 'web'
    },
    
    // Auth0 provider information
    provider: {
      type: String,
      default: 'auth0'
    },
    
    // IP address of last login
    lastLoginIP: {
      type: String
    },
    
    // User agent of last login
    lastLoginUserAgent: {
      type: String
    }
  }
}, {
  // Add createdAt and updatedAt timestamps
  timestamps: true,
  
  // Enable versioning for optimistic locking
  versionKey: '__v' 
});

// Indexes for better query performance
userSchema.index({ email: 1 });
userSchema.index({ auth0Id: 1 });
userSchema.index({ status: 1 });
userSchema.index({ 'plan.type': 1 });
userSchema.index({ lastLogin: -1 });

// Virtual for full name
userSchema.virtual('fullName').get(function() {
  return this.name || this.nickname || this.email.split('@')[0];
});

// Virtual for plan display name
userSchema.virtual('planDisplayName').get(function() {
  const planNames = {
    'free': 'Free Plan',
    'pro': 'Pro Plan',
    'enterprise': 'Enterprise Plan'
  };
  return planNames[this.plan.type] || 'Unknown Plan';
});

// Virtual for current month usage percentage
userSchema.virtual('monthlyUsagePercentage').get(function() {
  const used = this.usage.currentMonth.documentsProcessed;
  const limit = this.plan.limits.monthlyDocuments;
  return Math.round((used / limit) * 100);
});

// Virtual for storage usage percentage
userSchema.virtual('storageUsagePercentage').get(function() {
  const used = this.usage.currentMonth.storageUsed;
  const limit = this.plan.limits.maxStorage;
  return Math.round((used / limit) * 100);
});

// Virtual for formatted storage usage
userSchema.virtual('storageUsageFormatted').get(function() {
  return this.formatBytes(this.usage.currentMonth.storageUsed);
});

// Virtual for formatted storage limit
userSchema.virtual('storageLimitFormatted').get(function() {
  return this.formatBytes(this.plan.limits.maxStorage);
});

// Instance Methods

// Format bytes to human readable format
userSchema.methods.formatBytes = function(bytes) {
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  if (bytes === 0) return '0 B';
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return Math.round(bytes / Math.pow(1024, i) * 100) / 100 + ' ' + sizes[i];
};

// Update last login information
userSchema.methods.updateLastLogin = function(ip, userAgent) {
  this.lastLogin = new Date();
  this.metadata.lastLoginIP = ip;
  this.metadata.lastLoginUserAgent = userAgent;
  return this.save();
};

// Check if user can upload more documents this month
userSchema.methods.canUploadMore = function() {
  return this.usage.currentMonth.documentsProcessed < this.plan.limits.monthlyDocuments;
};

// Check if user has storage space available
userSchema.methods.hasStorageSpace = function(additionalBytes = 0) {
  const totalUsage = this.usage.currentMonth.storageUsed + additionalBytes;
  return totalUsage <= this.plan.limits.maxStorage;
};

// Increment monthly usage
userSchema.methods.incrementUsage = function(documents = 0, storageBytes = 0, processingTime = 0) {
  this.usage.currentMonth.documentsProcessed += documents;
  this.usage.currentMonth.storageUsed += storageBytes;
  this.usage.currentMonth.processingTime += processingTime;
  
  // Update lifetime stats
  this.usage.lifetime.totalDocuments += documents;
  this.usage.lifetime.totalProcessingTime += processingTime;
  if (documents > 0) {
    this.usage.lifetime.totalUploads += 1;
  }
  
  return this.save();
};

// Reset monthly usage (called monthly)
userSchema.methods.resetMonthlyUsage = function() {
  this.usage.currentMonth.documentsProcessed = 0;
  this.usage.currentMonth.storageUsed = 0;
  this.usage.currentMonth.processingTime = 0;
  this.usage.currentMonth.lastReset = new Date();
  return this.save();
};

// Upgrade user plan
userSchema.methods.upgradePlan = function(newPlan, endDate = null) {
  const planLimits = {
    'free': {
      monthlyDocuments: 100,
      maxFileSize: 50 * 1024 * 1024, // 50MB
      maxStorage: 1024 * 1024 * 1024 // 1GB
    },
    'pro': {
      monthlyDocuments: 1000,
      maxFileSize: 100 * 1024 * 1024, // 100MB
      maxStorage: 10 * 1024 * 1024 * 1024 // 10GB
    },
    'enterprise': {
      monthlyDocuments: 10000,
      maxFileSize: 500 * 1024 * 1024, // 500MB
      maxStorage: 100 * 1024 * 1024 * 1024 // 100GB
    }
  };
  
  if (planLimits[newPlan]) {
    this.plan.type = newPlan;
    this.plan.limits = planLimits[newPlan];
    this.plan.planStartDate = new Date();
    this.plan.planEndDate = endDate;
  }
  
  return this.save();
};

// Update user profile from Auth0 data
userSchema.methods.updateFromAuth0 = function(auth0User) {
  this.email = auth0User.email || this.email;
  this.name = auth0User.name || this.name;
  this.nickname = auth0User.nickname || this.nickname;
  this.picture = auth0User.picture || this.picture;
  this.emailVerified = auth0User.email_verified || this.emailVerified;
  
  // Extract provider from Auth0 ID
  if (auth0User.sub) {
    const provider = auth0User.sub.split('|')[0];
    this.metadata.provider = provider;
  }
  
  return this.save();
};

// Static Methods

// Find user by Auth0 ID
userSchema.statics.findByAuth0Id = function(auth0Id) {
  return this.findOne({ auth0Id });
};

// Find user by email
userSchema.statics.findByEmail = function(email) {
  return this.findOne({ email: email.toLowerCase() });
};

// Create user from Auth0 data
userSchema.statics.createFromAuth0 = function(auth0User) {
  const provider = auth0User.sub ? auth0User.sub.split('|')[0] : 'auth0';
  
  return this.create({
    auth0Id: auth0User.sub,
    email: auth0User.email,
    name: auth0User.name,
    nickname: auth0User.nickname,
    picture: auth0User.picture,
    emailVerified: auth0User.email_verified || false,
    metadata: {
      provider: provider,
      registrationSource: 'web'
    }
  });
};

// Find users who need monthly usage reset
userSchema.statics.findUsersNeedingReset = function() {
  const oneMonthAgo = new Date();
  oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
  
  return this.find({
    'usage.currentMonth.lastReset': { $lt: oneMonthAgo }
  });
};

// Get user statistics
userSchema.statics.getOverallStats = function() {
  return this.aggregate([
    {
      $group: {
        _id: null,
        totalUsers: { $sum: 1 },
        activeUsers: {
          $sum: {
            $cond: [{ $eq: ['$status', 'active'] }, 1, 0]
          }
        },
        freeUsers: {
          $sum: {
            $cond: [{ $eq: ['$plan.type', 'free'] }, 1, 0]
          }
        },
        proUsers: {
          $sum: {
            $cond: [{ $eq: ['$plan.type', 'pro'] }, 1, 0]
          }
        },
        enterpriseUsers: {
          $sum: {
            $cond: [{ $eq: ['$plan.type', 'enterprise'] }, 1, 0]
          }
        },
        totalDocumentsProcessed: { $sum: '$usage.lifetime.totalDocuments' },
        totalUploads: { $sum: '$usage.lifetime.totalUploads' }
      }
    }
  ]);
};

// Pre-save middleware
userSchema.pre('save', function(next) {
  // Ensure email is lowercase
  if (this.email) {
    this.email = this.email.toLowerCase();
  }
  
  // Check if monthly usage should be reset
  const now = new Date();
  const lastReset = this.usage.currentMonth.lastReset;
  const oneMonthAgo = new Date();
  oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
  
  if (lastReset < oneMonthAgo) {
    this.resetMonthlyUsage();
  }
  
  next();
});

// Post-save middleware for logging
userSchema.post('save', function(doc) {
  if (this.isNew) {
    console.log(`New user created: ${doc.email} (${doc.auth0Id})`);
  }
});

// Transform output for JSON responses
userSchema.set('toJSON', {
  virtuals: true,
  transform: function(doc, ret) {
    // Remove sensitive data from client responses
    delete ret.metadata.lastLoginIP;
    delete ret.metadata.lastLoginUserAgent;
    delete ret.__v;
    return ret;
  }
});

// Export the model
module.exports = mongoose.model('User', userSchema);