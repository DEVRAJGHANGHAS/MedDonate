/* =====================================================================
   WORKFLOW STATE MACHINES (server/utils/stateMachines.js)
   Enforces valid status transitions server-side across NGOs, Batches,
   Requests, and Donations. Illegal transitions return 409 Conflict.
   ===================================================================== */
'use strict';

var NGO_TRANSITIONS = {
  pending:      ['under_review', 'needs_info', 'approved', 'rejected', 'suspended'],
  under_review: ['pending', 'needs_info', 'approved', 'rejected', 'suspended'],
  needs_info:   ['pending', 'under_review', 'approved', 'rejected', 'suspended'],
  approved:     ['suspended'],
  rejected:     ['pending', 'under_review'],
  suspended:    ['approved', 'rejected']
};

var BATCH_TRANSITIONS = {
  Received:   ['In Stock'],
  'In Stock': ['Dispatched'],
  Dispatched: ['Delivered'],
  Delivered:  []
};

var REQUEST_TRANSITIONS = {
  Pending:    ['Approved', 'Rejected'],
  Approved:   ['Packed', 'Dispatched', 'Rejected'],
  Packed:     ['Dispatched', 'Rejected'],
  Dispatched: ['Delivered'],
  Delivered:  [],
  Rejected:   ['Pending']
};

var DONATION_TRANSITIONS = {
  Received:   ['Verified', 'In Stock', 'Rejected'],
  Verified:   ['In Stock', 'Dispatched', 'Delivered'],
  'In Stock': ['Dispatched', 'Delivered'],
  Dispatched: ['Delivered'],
  Delivered:  [],
  Rejected:   []
};

function canTransition(table, currentState, nextState) {
  if (!table || !currentState || !nextState) return false;
  var allowed = table[currentState];
  return Array.isArray(allowed) && allowed.indexOf(nextState) !== -1;
}

module.exports = {
  NGO_TRANSITIONS: NGO_TRANSITIONS,
  BATCH_TRANSITIONS: BATCH_TRANSITIONS,
  REQUEST_TRANSITIONS: REQUEST_TRANSITIONS,
  DONATION_TRANSITIONS: DONATION_TRANSITIONS,
  canTransition: canTransition
};
