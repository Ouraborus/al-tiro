import { describe, expect, it } from 'vitest';
import { merchantId, storeId } from '../shared/ids.js';
import { ReviewerAssignment } from './reviewer-assignment.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const REVIEWER = merchantId('merchant-reviewer');
const SELLER = merchantId('merchant-seller');

describe('ReviewerAssignment (#336)', () => {
  it('links a reviewer to one store, with who assigned it and when', () => {
    const assignment = ReviewerAssignment.create({
      reviewerId: REVIEWER,
      storeId: storeId('store-a'),
      assignedBy: SELLER,
      now: NOW,
    });
    expect(assignment.reviewerId).toBe(REVIEWER);
    expect(assignment.storeId).toBe('store-a');
    expect(assignment.assignedBy).toBe(SELLER);
    expect(assignment.assignedAt).toEqual(NOW);
    expect(assignment.toSnapshot()).toEqual({
      reviewerId: REVIEWER,
      storeId: storeId('store-a'),
      assignedBy: SELLER,
      assignedAt: NOW,
    });
  });

  it('restores a legacy assignment copied from the old storeId, with no assigning seller', () => {
    const assignment = ReviewerAssignment.restore({
      reviewerId: REVIEWER,
      storeId: storeId('store-demo'),
      assignedBy: null,
      assignedAt: NOW,
    });
    expect(assignment.assignedBy).toBeNull();
    expect(assignment.storeId).toBe('store-demo');
    expect(assignment.assignedAt).toBeInstanceOf(Date);
  });

  it('keeps two assignments of the same reviewer to different stores independent', () => {
    const a = ReviewerAssignment.create({
      reviewerId: REVIEWER,
      storeId: storeId('store-a'),
      assignedBy: SELLER,
      now: NOW,
    });
    const b = ReviewerAssignment.create({
      reviewerId: REVIEWER,
      storeId: storeId('store-b'),
      assignedBy: SELLER,
      now: NOW,
    });
    expect(a.storeId).not.toBe(b.storeId);
    expect(a.reviewerId).toBe(b.reviewerId);
  });
});
