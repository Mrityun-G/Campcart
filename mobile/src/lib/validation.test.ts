import { describe, expect, it } from '@jest/globals'

import { EMPTY_LISTING, validateListing } from './validation'

const validListing = {
  ...EMPTY_LISTING,
  title: 'Scientific calculator',
  category_id: 'calculators',
  description: 'Casio calculator works well and includes its protective case.',
  original_price: '1500',
  selling_price: '900',
  condition: 'good',
}

describe('listing validation', () => {
  it('accepts a meaningful listing with positive prices', () => {
    expect(validateListing(validListing)).toEqual({})
  })

  it('rejects zero or malformed prices and descriptions without enough detail', () => {
    expect(validateListing({
      ...validListing,
      selling_price: '0',
      description: 'Nice item',
    })).toMatchObject({
      selling_price: 'Must be more than ₹0',
      description: 'Describe the item in at least 20 characters',
    })
  })

  it('does not allow a purchase date in the future', () => {
    expect(validateListing({ ...validListing, purchase_date: '2035-01-01' }, new Date('2030-01-01'))).toHaveProperty('purchase_date')
  })
})
