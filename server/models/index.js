/* =====================================================================
   MODEL INDEX (server/models/index.js)
   Central export for all Mongoose collections.
   ===================================================================== */
'use strict';

var User = require('./User');
var Ngo = require('./Ngo');
var Document = require('./Document');
var Donation = require('./Donation');
var DonorListing = require('./DonorListing');
var NgoListing = require('./NgoListing');
var Batch = require('./Batch');
var Request = require('./Request');
var InventoryItem = require('./InventoryItem');
var StockLedger = require('./StockLedger');
var volunteerModels = require('./Volunteer');
var platformModels = require('./Platform');

module.exports = {
  User: User,
  Ngo: Ngo,
  Document: Document,
  Donation: Donation,
  DonorListing: DonorListing,
  NgoListing: NgoListing,
  Batch: Batch,
  Request: Request,
  InventoryItem: InventoryItem,
  StockLedger: StockLedger,
  VolunteerRecord: volunteerModels.VolunteerRecord,
  VolunteerShift: volunteerModels.VolunteerShift,
  VolunteerHour: volunteerModels.VolunteerHour,
  AuditLog: platformModels.AuditLog,
  Notification: platformModels.Notification,
  Settings: platformModels.Settings,
  Counter: platformModels.Counter,
  Beneficiary: platformModels.Beneficiary,
  ContactMessage: platformModels.ContactMessage,
  NewsletterSubscriber: platformModels.NewsletterSubscriber
};
