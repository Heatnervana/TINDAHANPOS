# Philippine Fiscal and Invoicing Research Brief for an Offline Retail POS

Status: research input for planning. Researched 2026-12-10 (Asia/Manila).
This is NOT legal or tax advice and does NOT establish compliance. Every rule below must be confirmed by a
qualified Philippine tax practitioner and/or the merchant's BIR Revenue District Office (RDO) before build or pilot.

## Summary (10 lines)

1. Since RA 11976 (EOPT Act) and RR 7-2024, the "Invoice" (not the Official Receipt) is the primary sales document; ORs are only supplementary documents.
2. RR 7-2024 Sec. 6(B) lists the required invoice fields; RR 6-2026 (effective 2026-10-16) adds a separate "creditable withholding tax" line when applicable.
3. A commercial POS still follows RMO 24-2023: the software vendor gets a free BIR Certificate of Accreditation per software version, and each merchant machine gets a Permit to Use (PTU) and Machine Identification Number (MIN).
4. The BIR Citizen's Charter 2026 says only the software supplier's eAccReg account can apply for a CRM/POS PTU for the merchant. The Acknowledgement Certificate (AC) is for CAS/CBA, not a standalone POS.
5. RMO 24-2023 lists the mandatory features: a non-resettable grand total of at least 12 digits with a reset counter, a Z-counter, X/Z readings, a daily e-journal (.txt), an activity log, non-volatile storage, at least 6-digit sequential invoice numbers, "REPRINT" marking, no training mode, backend reports (including SC/PWD/Solo Parent sales books and a Void report), and a "push"/JSON capability.
6. E-invoicing: RR 11-2025 as amended by RR 26-2025 and RMC 98-2026 sets 2026-12-31 for the first wave (e-commerce, large taxpayers, CAS/CBA "and other invoicing software"). Micro taxpayers (gross sales under PHP 3M) are exempt. POS users are a later wave, waiting on a future RR.
7. Senior citizen (SC) and PWD discounts are 20% plus VAT exemption, but only on listed goods and services; for a grocery that likely means medicines. JAO 24-02 adds a separate 5% on basic necessities and prime commodities (BNPC), capped at PHP 125 a week, with no VAT exemption. BMBEs and cooperatives are exempt from the 5%.
8. Solo parents (RA 11861) get 10% plus VAT exemption on baby's milk, food, micronutrient supplements, sanitary diapers and medicines for a child under 6. This matters for groceries, but the eligibility and mechanics need confirmation.
9. Books and records must be kept for 5 years (RR 7-2024 Sec. 4); computerized records are kept in electronic copies at the registered place of business.
10. Biggest uncertainties: whether a small (non-micro) POS merchant falls under "other invoicing software" for the 2026-12-31 e-invoice mandate; current eSales reporting status; the accreditation validity term; the X/Z and backend report formats (RMO 24-2023 annexes not obtained); and rules for machine replacement and backups.

Evidence labels used below: **[A] Confirmed** = read in the official text (or a faithful copy of the scan);
**[B] Secondary/interpretation** = law-firm, Big-4, vendor, or our own reading; **[C] Unknown / needs qualified review**.

---

## 1. EOPT Act (RA 11976) and RR 7-2024: invoices replace official receipts

### [A] Confirmed
- RA 11976 (EOPT Act), approved 2024-01-05, amended NIRC Secs. 113, 235, 236, 237, 238 and set taxpayer size
  classes: Micro = gross sales below PHP 3M; Small = PHP 3M to below PHP 20M; Medium and Large above that (Sec. 21(b)).
  https://lawphil.net/statutes/repacts/ra2024/ra_11976_2024.html
- RR 7-2024 (issued 2024-04-11) implements the EOPT invoicing and registration rules. Its invoicing provisions took effect
  2024-04-27 (RMC 77-2024). Digest: https://bir-cdn.bir.gov.ph/BIR/pdf/RR%207-2024.pdf ;
  RMC 77-2024 digest: https://bir-cdn.bir.gov.ph/BIR/pdf/RMC%20No.%2077-2024%20Digest.pdf
  (Full RR 7-2024 text read from a third-party copy:
  https://www.offshore-management.com.ph/blog/wordpress/wp-content/uploads/2024/05/RR-7-2024_Full.pdf . It is consistent with the BIR digest.)
- **When to issue (RR 7-2024 Sec. 6(A); NIRC Sec. 237(A)):**
  - A VAT-registered seller issues a VAT invoice for every sale, regardless of amount (RR 7-2024 Sec. 3(A)).
  - A non-VAT seller must issue an invoice for any sale of PHP 500 or more, or whenever the buyer asks.
  - If single sales fall below PHP 500 but the day's total reaches PHP 500, one invoice is issued for the aggregate at the end of the day.
  - The PHP 500 threshold is CPI-adjusted every 3 years from 2024-01-22 (RMC 77-2024).
- **Invoice fields, all sellers (RR 7-2024 Sec. 6(B)):**
  - B.1 registered name per the BIR Certificate of Registration (COR); the trade name is optional.
  - B.2 "VAT Reg TIN" or "Non-VAT Reg TIN" plus the TIN with branch code (e.g. 123-456-789-00000).
  - B.3 registered business address where the invoice is used.
  - B.4 the word "Invoice"; any descriptor may be added, but "Invoice" must be prominent.
  - B.5 date of transaction.
  - B.6 space for the buyer's name, address and TIN. Address and TIN are not required for B2C sales to end consumers.
  - B.7 serial number.
  - B.8 quantity; B.9 unit cost; B.10 description.
  - B.11 total amount, VAT-inclusive if VAT-registered; B.12 VAT shown as a separate item.
  - B.13 for mixed transactions: VATable Sales, VAT Amount, Zero-Rated Sales and VAT-Exempt Sales.
  - B.14 if separate invoices are used: "VAT-Exempt Sale" or "Zero-Rated Sale".
  - B.15 supplementary documents carry "THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX." in bold.
  - B.16 a seller not subject to VAT or percentage tax prints "EXEMPT".
  - B.17 a non-VAT seller with percentage-tax sales plus Sec. 109 exempt sales shows a breakdown of Sales Subject to Percentage Tax (SSPT) and Exempt Sales.
  - B.18 SC/PWD/NAAC/Solo Parent/Medal of Valor fields (see section 4).
  - B.20 CRM/POS invoices print the MIN and the machine serial number (or HDD serial/software license number for a "cloned" PC) at the top, "REPRINT" on reprints, and the BIR Final PTU number at the bottom.
- **VAT invoice extra fields (RR 7-2024 Sec. 3(B)):** for a sale of PHP 1,000 or more to a VAT-registered buyer, the buyer's
  registered name, address and TIN must appear.
- **Penalty and input-tax consequences:**
  - A non-VAT seller who issues a VAT invoice is liable for VAT plus a 50% surcharge (Sec. 3(D)).
  - Missing buyer-critical fields void the buyer's input-tax claim: amount, VAT, names/TINs, description, date (Sec. 3(D)(3)).
- **Creditable withholding tax (CWT) line:** RR 6-2026 (dated 2026-08-25) adds item 22 to RR 7-2024 Sec. 6(B): "The amount of
  Creditable Withholding Tax, if applicable, shall be shown as a separate item." Existing invoice stock may be used once stamped
  "Less: Withholding Tax". https://bir-cdn.bir.gov.ph/BIR/pdf/RR%20No.%206-2026.pdf
  - RMC 112-2026 Annex B says it took effect 2026-10-16.
  - CRM/POS may show the CWT field permanently or only when applicable.
  - A CWT-only change is a "Limited System Change" and does not need a new PTU or accreditation.
  - https://bir-cdn.bir.gov.ph/BIR/pdf/RMC%20No.%20112-2026%20Annex%20A.pdf
- **Transition (RR 11-2024, dated 2024-05-27, amending RR 7-2024 Sec. 8):**
  - CRM/POS may rename "Official Receipt" to "Invoice" as a minor enhancement, with no supplier re-accreditation and no new PTU.
  - The invoice series must continue the last OR series.
  - A notice of the starting invoice number is due within 30 days of reconfiguration or by 2024-12-31, whichever comes first.
  - Machine-printed "Official Receipts" after 2024-12-31 are treated as non-issuance of an invoice: fine of PHP 1,000 to 50,000 and imprisonment of 2 to 4 years under NIRC Sec. 264(a).
  - https://bir-cdn.bir.gov.ph/BIR/pdf/RR%20No.%2011-2024.pdf
- **Invoice types and numbering:** each invoice type or name in use (e.g. Cash Invoice, Charge Invoice) needs its own serial series.
  A prefix or suffix may be used to keep series distinct (RMC 77-2024 digest).

### [B] Secondary / interpretation
- A new POS (built after the transition) should only ever print "Invoice"-family titles; "Official Receipt" may appear only on
  supplementary proof-of-payment documents, for example when an utang (credit) sale is paid later (RMC 77-2024).
- Printing an invoice for every sale, VAT or non-VAT, is the simplest way to satisfy the PHP 500 rule and the daily-aggregate rule.

### [C] Unknown / needs confirmation
- The CPI-adjusted PHP 500 figure after the first 3-year review (due around 2027-01) has not been published as far as we found.
- RR 6-2026 numbers the CWT item "22", but our RR 7-2024 copy ends at B.21. Another amendment between them may exist; obtain a
  consolidated Sec. 6(B).
- RMC 112-2026 main text was not obtained; secondary sources say POS outside the e-invoice mandate must add the CWT field by
  2027-03-31 (e.g. https://cloudcfo.ph/blog/creditable-withholding-tax-on-invoices).

---

## 2. Registration of POS software and machines

### [A] Confirmed
- **Governing order for sales machines and software: RMO 24-2023 (2023-06-26).**
  - It covers CRMs, bundled POS, standalone "POS Software", subscription e-invoicing/e-receipting software, and other sales machines.
  - Computerized Accounting Systems (CAS) are excluded.
  - Digest: https://bir-cdn.bir.gov.ph/local/pdf/RMO%20No.%2024-2023%20Digest%20FINAL.pdf
  - Full scan (third-party copy): https://ablola.co/wp-content/uploads/2026/04/RMO-No.-24-2023-Prescribes-the-revised-policies-and-procedures-relative-to-the-accreditation-of-Cash-Register-Machines-CRMs-Point-of-Sale-POS-and.pdf
- **Vendor ("supplier/developer") obligations under RMO 24-2023:**
  - Enroll in the Enhanced eAccReg System by filing a notarized Sworn Declaration with its own RDO or LT Office.
  - Apply online for accreditation and hand in the documents on the checklist.
  - Give a system demonstration to a Technical Working Group, attesting the required features (section 3) in a notarized Sworn Statement.
  - On approval, receive a Certificate of Accreditation with an Accreditation Number per brand/model/system/software version. The target is within 20 working days.
  - Accreditation is free of charge.
  - "Major enhancements" (version upgrades, new functionality or reports, database platform change, hardware change for bundled systems) require re-accreditation with a comparative feature matrix. "Minor enhancements" (UI rearrangement, transparent security controls) need only notice to the RDO.
  - Grounds for revoking accreditation include tampering with sales data and "sales suppression software".
  - A merchant that develops or customizes its own POS is a "pseudo-supplier" and must also be accredited.
  - The vendor's name, address, TIN with branch code, Accreditation No. with date issued/valid until, and PTU No. with date issued must print at the bottom of invoices (RMO 24-2023 Sec. on invoice information).
- **Merchant ("taxpayer-user") obligations:**
  - Hold a PTU for each CRM/POS machine, applied for through eAccReg.
  - Per the BIR Citizen's Charter 2026 (1st ed.), service 25: "Only the Software Supplier / Provider Account can apply for PTU
    CRM/POS Machine in behalf of the taxpayer-user." The RDO approves within 1 day; no fee. The taxpayer prints the PTU from eAccReg; the supplier cannot.
  - Service 24 covers eAccReg account enrollment for both suppliers and users.
  - https://bir-cdn.bir.gov.ph/BIR/pdf/BIR%20Citizen's%20Charter%20(2026%20Edition)%20final.pdf
- **MIN:** a unique number issued to the CRM/POS on eAccReg registration. It identifies the machine for eSales reporting
  (RMO 24-2023 Sec. II) and must print on each invoice (RR 7-2024 Sec. 6(B)(20)).
- **PTU validity:** CRM/POS PTUs do not expire and need not be cancelled when the supplier's accreditation expires. Suppliers whose
  accreditation was valid to 2025-07-31 onward must re-apply under RMO 24-2023 (RMC 72-2025, 2025-07-14, citing RR 6-2022).
  https://bir-cdn.bir.gov.ph/BIR/pdf/RMC%20No.%2072-2025%20Digest.pdf
- **Acknowledgement Certificate (AC):** applies to CAS/CBA and their components (RR 7-2024 Sec. 5(C)(2)(c)). The CRM/POS route remains PTU.
- **Separate e-invoicing permits:** a Permit to Issue (PTI) Electronic Invoice is needed before issuing e-invoices. It is distinct
  from a PTU or AC, and changing the e-invoicing software needs a new or amended PTI (RMC 98-2026 items II.7, IV.12).
  - EIS Certification is due within 6 months of the PTI (IV.15).
  - A Permit to Transmit (PTT) is needed only once the Commissioner orders sales reporting.
  - https://bir-cdn.bir.gov.ph/BIR/pdf/RMC%20No.%2098-2026%20redacted.pdf

### [B] Secondary / interpretation
- RMC 110-2026 (2026-10-16) creates accreditation for third-party "e-invoicing service providers" (ESPs). Its thresholds include 5M transactions a year and 1,000 accounts, with a 5-year validity. KPMG says ESP accreditation does not replace POS registration, and in-house single-taxpayer systems stay under POS/CAS rules.
  https://kpmg.com/us/en/taxnewsflash/news/2026/10/philippines-accreditation-framework-e-invoicing-service-providers.html
  - A small offline POS vendor would likely not qualify as an ESP. If merchants later need e-invoicing, an accredited ESP or a separate PTI path may be required.
- Several vendor blogs say the PTU was "replaced" for POS. That is wrong for CRM/POS: the 2026 Citizen's Charter still runs PTU services.

### [C] Unknown / needs confirmation
- The term of a Certificate of Accreditation under RMO 24-2023 is not stated in the text we read (RMC 107-2019 set earlier terms; not reviewed).
- Whether a Windows PC POS counts as a "cloned machine" (printing the HDD serial or software license number) and which identifier BIR
  expects for SSD/NVMe drives.
- The current eAccReg documentary checklist for supplier accreditation (Annex B) and the functional checklist (Annex F).
- How RMO 24-2023's table treats "POS as component of CAS" (AC vs PTU). The table's checkmarks were lost in the digest.

---

## 3. Mandatory POS features

### [A] Confirmed (RMO 24-2023 Sec. IV(5) unless noted)
- **Accumulated Grand Total Sales:** at least 12 digits including 2 decimals, never truncated on the Z-reading.
  - The reset counter advances by 1 each time the grand total is exhausted and shows on the Z-reading. It returns to zero only on PTU retirement/cancellation.
  - Each reset needs a letter to the RDO within 3 days, with the Z-reading attached. The penalty is PHP 1,000 per missed letter, up to PHP 25,000 a year (NIRC Sec. 250).
- **Tamper-free:** no "Training Mode" or "No Sale" mode once deployed. Training-only machines must print "THIS IS NOT A SALES INVOICE/OFFICIAL RECEIPT. PLEASE REQUEST FROM SELLER YOUR SALES INVOICE/OFFICIAL RECEIPT."
- **Activity/transaction log:** records every action (extract, push/pull, edit, delete), the user (including root/admin and remote vendor access), the values, and the date/time.
- **Non-volatile memory:** keeps data when power is off, or has a recovery/backup system that retains data for the retention period (the RMO cites RR 5-2014).
- **E-journal (POS):** a copy of every principal and supplementary invoice, every adjustment document (return, void, cancellation, refund), and every X- and Z-reading.
  - Saved daily as a single .txt file or standard text document.
  - Not the same as the eSales report or the sales journal.
- **X-reading:** cashier accountability / end-of-shift report.
- **Z-reading:** end-of-day report covering:
  - total sales for the day and the accumulated grand total (previous and present);
  - breakdown into VATable sales, VAT-exempt sales, zero-rated sales and VAT amount;
  - modes of payment;
  - the Z-counter and reset counter;
  - void/return/refund details.
  - No sales or adjustments dated for the same business day are allowed after the Z-reading, whatever the business-day cut-off.
  - Readings must be reprintable at any time.
  - The Z-counter does not increase on reprints (Sec. II(21), (22)).
- **Backend reports:** a BIR Sales Summary Report separating VATable/Exempt/Zero-rated, plus SC, PWD, NAAC and Solo Parent sales books/reports and a Void report.
  - A POS needs no manual sales book, because it must print these on demand.
  - System invoices replaced by manual invoices must appear as an adjustment in the backend report (RR 16-2018 cited).
- **Sequential numbering:** invoice serial of at least 6 digits, zero-padded, never truncated.
  - An optional reset counter may be added as a prefix/suffix (e.g. "00-000001").
  - The numbering mechanism must not be disturbed.
  - If the system also has a transaction number, the invoice number must be a different series (RMO 24-2023 invoice-information section).
- **Reprint:** must not distort stored data. Reprints show "REPRINT" with the reprint date and time (also RR 7-2024 B.20.c).
- **"Push" functionality ("if applicable"):** able to send sales data to the BIR EIS in real time or near real time in the e-invoice JSON format.
  For e-invoices, transmission is JSON with an "EIS Unique ID".
- **Data retention:** kept for the preservation period and maintained or accessible at the registered place of business where the machine is used.
- **Supplementary and adjustment documents** (return, void, cancellation, refund) carry "THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX." (RMO 24-2023; RR 7-2024 B.15).
- **Sales journal:** VAT persons keep a subsidiary sales journal and purchase journal recording daily sales (RR 7-2024 Sec. 3(C)).
- **E-invoice corrections:** for actual e-invoices, a decrease is made by a Credit Note/Memo referencing the original, and an increase by a new e-invoice.
  An issued e-invoice may not be deleted or altered (RMC 98-2026 IV.8).
- **eSales (legacy):** CRM/POS users enrolled in eSales submit a monthly report per machine, even with zero sales, until the PTU and MIN are cancelled. The report contains:
  - the MIN and the period;
  - the VATable (net), zero-rated, exempt and percentage-tax sales breakdown;
  - the last invoice number.
  - Due on the 8th (even last TIN digit) or 10th (odd) of the following month (RMO 12-2012, under RR 5-2005).
  - https://bir-cdn.bir.gov.ph/BIR/pdf/63728rmo12_12.pdf
- **E-invoicing (EIS) timeline:**
  - RR 11-2025, Sec. 3(A): mandated e-invoice issuers are (1) e-commerce/internet sellers, (2) LTS taxpayers, (3) Large taxpayers, and (4) "Taxpayers using CAS, and CBA with Accounting Records (with electronic invoicing) and other invoicing software".
  - "Taxpayers using Point-of-Sales (POS) System" are in item 5(iii), which applies only "upon the establishment by the BIR of a system capable of storing and processing" the data. A separate RR will set that date (Sec. 6).
  - Micro taxpayers are exempt from items (1), (4) and (5) and "may also use CAS, CRM, and POS System, in lieu of electronic invoices" (Sec. 4).
  - System-printed invoices without e-reporting capability are not e-invoices (Sec. 3(A)).
  - https://bir-cdn.bir.gov.ph/BIR/pdf/RR%20No.%2011-2025.pdf
  - RR 26-2025 (dated 2025-09-05) moved the items (1) to (4) deadline to 2026-12-31 and kept POS users in the later wave. The Commissioner may extend further.
    https://bir-cdn.bir.gov.ph/BIR/pdf/RR%20No.%2026-2025.pdf
  - RMC 98-2026 (2026-09-22, effective immediately) repeats the 2026-12-31 date for its coverage list. That list does not mention POS; it exempts Micro taxpayers and separates e-invoicing (Sec. 237) from e-sales reporting (Sec. 237-A, deferred to future guidelines).
    BIR press release 2026-09-23: https://bir-cdn.bir.gov.ph/BIR/pdf/PR101SEP2326.pdf

### [B] Secondary / interpretation
- An offline POS can meet the "push" item only in the "if applicable" sense. A queued export or transmission design should be kept
  possible and not hard-blocked by the architecture.
- No secondary source we found reports a further EIS extension as of early December 2026.

### [C] Unknown / needs confirmation
- **The biggest open item:** does a small (PHP 3M to below 20M) retailer using an accredited POS fall into "other invoicing software"
  (mandated by 2026-12-31) or into "POS System" users (later wave)? Also, does a store that also sells online count as an
  "e-commerce" taxpayer (mandated by 2026-12-31 unless micro)?
- Whether eSales monthly reporting (RMO 12-2012) is still actively enforced for new POS PTUs in 2026, and its current file format.
- The exact layouts of the X-reading (Annex D-1), Z-reading (D-2), Sales Summary (E-1) and SC/PWD/NAAC/Solo Parent sales books
  (E-2 to E-5). These annexes were not in the copies we read and must be obtained.
- Whether RMO 24-2023's "Push" and "Sales Data Transmission" items are pass/fail for a non-e-invoicing offline POS at the accreditation demo.

---

## 4. Senior citizen, PWD and solo parent discounts

### [A] Confirmed
- **Senior citizens, RA 9994 (approved 2010-02-15), Sec. 4(a):** 20% discount plus VAT exemption "where applicable", for the
  senior's exclusive use, on a defined list:
  - medicines, flu/pneumococcal vaccines and DOH-designated medical supplies;
  - medical/dental services and professional fees;
  - transport fares;
  - hotels, restaurants and recreation;
  - admission fees;
  - funeral services.
  - General groceries are not on the list.
  - Promotional discount or SC discount, whichever is higher; no double discounts.
  - Establishments deduct the discount from gross income.
  - ID: OSCA ID or other proof of Filipino citizenship and age 60 or over.
  - https://lawphil.net/statutes/repacts/ra2010/ra_9994_2010.html
- **PWD, RA 10754 (approved 2016-03-23):** the same 20% plus VAT exemption structure, with "medicines in all drugstores" among the items.
  - ID issued by the mayor or barangay captain, a passport, or an NCWDP transport ID.
  - No double discounts.
  - https://lawphil.net/statutes/repacts/ra2016/ra_10754_2016.html
- **Basic necessities and prime commodities, Joint DTI-DA-DOE Administrative Order (JAO) No. 24-02 (signed 2024-03-21):** a 5% special discount for SC and PWD on BNPC.
  - The 5% is taken from the regular retail price, "without exemption from VAT".
  - The total discount may not exceed PHP 125 per calendar week, with no carry-over. Purchases cap at PHP 2,500 a week, covering at least 4 kinds of items if the cap is used.
  - The purchase booklet must be presented every time; it may be electronic.
  - Promo price or 5%, whichever is higher.
  - Representatives need an authorization letter (valid 7 days), the senior's or PWD's ID and the booklet.
  - **Exempt establishments: BMBEs registered under RA 9178, and CDA-registered cooperatives.**
  - **Covered basic necessities:** rice (except imported specialty), corn, local bread, local fish and marine products, local fresh pork/beef/poultry, fresh eggs, local bottled water, fresh and processed milk, local vegetables and root crops, fresh fruits, local instant noodles, local coffee, sugar, cooking oils, iodized salt, local laundry soap and detergent, local firewood and charcoal, plain candles, household LPG up to 11 kg (once every 5 months), kerosene up to 2 L a month.
  - **Covered prime commodities:** flour; local dried, processed or canned meat; other local dairy; onions and garlic; local vinegar, patis and soy sauce; toilet and bath soap; fertilizer and pesticides; feeds and veterinary products; pad paper and school supplies; construction materials (cement, GI sheets, hollow blocks, plywood, nails, steel wire); single-use batteries; electrical supplies and bulbs.
  - https://ncda.gov.ph/2024-revised-rules-on-granting-special-discounts-to-senior-citizens-and-persons-with-disability-on-purchase-of-basic-necessities-and-prime-commodities-joint-administrative-order-no-24-02-series-of-2/
- **Solo parents, RA 11861 (lapsed into law 2022-06-04), adding Sec. 15(b) to RA 8972:** 10% discount plus VAT exemption.
  - Covered items: baby's milk, food and micronutrient supplements, sanitary diapers, prescribed medicines, vaccines and medical supplies.
  - Applies from birth until the child turns 6.
  - The solo parent must earn less than PHP 250,000 a year (adjustable).
  - The Solo Parent ID and solo parent booklet must be presented.
  - https://lawphil.net/statutes/repacts/ra2022/ra_11861_2022.html
- **What the invoice must show (RR 7-2024 Sec. 6(B)(18)):** space for:
  - the SC ID (or other government ID showing name, picture, birth date and nationality), PWD ID, PNSTM ID, Solo Parent ID or Medal of Valor (MOV) ID number;
  - the discount amount, with a detailed breakdown of the 5% or 20% and the 12% VAT exemption;
  - the buyer's signature (not needed for SC/PWD online or app purchases).
- **RMO 24-2023 also lists:** the SC/PWD/NAAC/Solo Parent TIN "if any", the ID number, the discount breakdown and the signature.
- **Computation and records (BIR RR 7-2010, Senior Citizens):**
  - The discount is computed on the price net of VAT, and the seller may not bill VAT to the senior.
  - Gross price and discount are shown separately on the invoice.
  - The machine tape must segregate exempt sales from taxable sales.
  - The seller keeps a "separate and accurate record of sales" with the senior's name, OSCA ID, gross sales, discount, date and invoice number.
  - Percentage tax and other indirect taxes are not exempt.
  - Third-party copy: https://dev.lawyerly.ph/laws/55830

### [B] Secondary / interpretation
- Worked example for a VAT-registered seller, 20% item: a VAT-inclusive price of PHP 112.00 has a VAT-exempt base of 112/1.12 = 100.00.
  The 20% discount is 20.00, so the senior pays 80.00 and VAT is 0.00. The invoice shows the line in "VAT-Exempt Sales" with "Less: SC
  discount" (RMC 38-2012 as summarized by secondary sources; not read directly).
- For a non-VAT seller, the 20% is taken on the selling price, since there is no VAT to remove (interpretation).
- For the 5% BNPC discount, the item stays VATable (if VATable). Many BNPC items, such as rice, fresh produce, fish and eggs, are VAT-exempt
  under NIRC Sec. 109(A) regardless (interpretation; Sec. 109 not re-read here).
- In a sari-sari or grocery, the 20% applies mainly to medicines. Whether a non-drugstore selling over-the-counter household remedies
  must honor it is unclear, because RA 9994 and RA 10754 word establishment coverage differently.
- Keeping ID numbers and signatures creates personal data; Data Privacy Act (RA 10173) controls are advisable (interpretation).

### [C] Unknown / needs confirmation
- Our research did not verify the BIR regulation number for PWD discount tax treatment or for solo-parent VAT-exemption mechanics.
- How to compute the 5% on a VAT-inclusive price, and how it shows on the invoice and Z-reading.
- How to enforce the PHP 125 weekly cap when the booklet is paper and the POS is offline (the booklet is the control).
- Whether the solo-parent benefit's establishment coverage and the IRR's income-proof rules oblige a sari-sari store.
- Whether BMBE status exempts a store from SC/PWD 20% or solo-parent obligations. JAO 24-02 exempts BMBEs only from the 5%.

---

## 5. VAT vs non-VAT (percentage tax) merchants, thresholds, BMBE

### [A] Confirmed
- **VAT threshold:** sales not exceeding PHP 3,000,000 a year by a non-VAT-registered person are VAT-exempt under NIRC Sec. 109(CC).
  Such a person pays 3% percentage tax on gross quarterly sales under Sec. 116 (the temporary 1% ran 2020-07-01 to 2023-06-30);
  cooperatives are exempt. RA 11534: https://lawphil.net/statutes/repacts/ra2021/ra_11534_2021.html
- **EOPT size classes:** Micro is under PHP 3M, the same line as the VAT threshold (RA 11976 Sec. 21(b)). Micro taxpayers are exempt from the
  e-invoice mandate (RR 11-2025 Sec. 4).
- **How VAT treatments must appear:**
  - A VAT seller with mixed sales shows VATable Sales, VAT Amount, VAT-Exempt Sales and Zero-Rated Sales on one invoice, or issues separate invoices labelled "VAT-Exempt Sale" or "Zero-Rated Sale" (RR 7-2024 3(B), 6(B)(13)-(14); RMC 77-2024).
  - Wrongly omitting the "VAT-Exempt Sale" label makes the sale VATable (Sec. 3(D)(2)).
  - Non-VAT sellers print "Non-VAT Reg TIN". "EXEMPT" is printed if the seller has no VAT or percentage tax at all. SSPT vs Exempt Sales is broken down where applicable (6(B)(16)-(17)).
  - The Z-reading and Sales Summary separate VATable, exempt and zero-rated sales (RMO 24-2023).
- **BMBE:** BMBEs (RA 9178) are exempt from the JAO 24-02 5% BNPC discount (see section 4).

### [B] Secondary / interpretation
- BMBE registration exempts income tax on operations only. VAT or percentage tax still applies, and invoicing and registration
  obligations remain (e.g. https://www.respicio.ph/commentaries/bir-compliance-requirements-for-bmbe-owners). Not verified against RA 9178 or RR 9-2003 text.
- Individuals with gross sales at or below PHP 3M may elect the 8% income tax in lieu of graduated rates and percentage tax
  (TRAIN; not re-verified here). This changes whether the 3% percentage tax applies and so the SSPT breakdown.
- Zero-rated sales are unlikely for sari-sari stores (export-related). The POS should still support the category for completeness.

### [C] Unknown / needs confirmation
- Whether the PHP 3M threshold or classes were revised by any 2025 or 2026 law (none found).
- Per-item VAT classification of a typical grocery catalogue (rice, fresh produce, processed food, medicines) for a VAT-registered
  mini grocery. A practitioner needs to sign off on a default tax-code table.

---

## 6. Record retention and electronic records

### [A] Confirmed
- Books of accounts and other accounting records (including invoices and source documents) are kept for **5 years**. The clock starts the day
  after the return-filing deadline, or the filing date if late, for the year of the last entry.
  - Computerized books are kept in **electronic copies**; manual books in hard copy.
  - Records are kept longer if a protest or refund claim is pending.
  - RR 7-2024 Sec. 4; NIRC Sec. 235 as amended by RA 11976.
- Records must be kept intact, unaltered and unmutilated at the place of business and produced immediately on demand
  (RR 7-2024 Sec. 4(B)).
- Businesses that retire must submit their books within 10 days of retirement (Sec. 4(A)(6)).
- POS sales data is retained per the preservation rules and kept or accessible at the registered place of business (RMO 24-2023).

### [B] Secondary / interpretation
- The earlier 10-year rule (RR 5-2014, cited in RMO 24-2023) appears superseded by the statutory 5 years, per Aureada Law and similar commentary.
- Electronic-record maintenance standards were historically in RR 9-2009 (not read directly here).

### [C] Unknown / needs confirmation
- Whether a 5-year retention fully satisfies the "non-volatile memory" clause, which still cites RR 5-2014.
- Format and readability expectations for e-journals and backups kept 5+ years (media, export format, integrity proofs).
- Statute-of-limitation interplay: NIRC Secs. 203 and 222 allow up to 10 years for fraud cases. A practitioner should advise whether to keep data longer.

---

## 7. Offline operation, backups, machine replacement and transfer

### [A] Confirmed
- **Offline:** for actual e-invoice issuers, downtime (including no internet or a power outage) means issuing a BIR-authorized manual invoice.
  When the system is restored, each manual invoice is replaced by an e-invoice referencing the manual invoice number (RMC 98-2026 IV.11).
- **Manual replacement:** system invoices replaced by manual invoices are summarized and deducted, as an adjustment in the backend report,
  from eSales-reported sales (RMO 24-2023).
- **Buyer details:** if the POS cannot encode buyer details for a VAT-registered buyer, a manual ATP invoice must be issued, and the tape is attached to the duplicate (RMO 24-2023).
- **Backup:** non-volatile memory or a recovery/backup system is required (RMO 24-2023).
- **PTU cancellation (Citizen's Charter 2026, service 21):** triggered by retirement or cancellation of the machine, a new franchisee, transfer of use to another branch, or business/branch closure.
  - Documents: request letter; notarized sworn statement of readings; original PTU and decal; last-day Z-reading; last-day backend report; reprint of the last invoice.
  - The BIR inspects the machine and issues a Certificate of Cancellation, in about 3 days.
- **Older rules (RR 11-2004, possibly amended):**
  - Moving a machine to another location or branch, or repairing, upgrading or modifying it, needs prior written notice to the BIR.
  - Withdrawal needs prior approval, recording the reset counter, grand total and last receipt number, and surrender of the PTU (Secs. 10.3.4 to 10.3.7).
  - https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/10/39308
- **E-invoicing software change:** a change of e-invoicing software or platform needs a new or amended PTI (RMC 98-2026 IV.12).

### [B] Secondary / interpretation
- RMC 69-2020 governs PTU cancellation procedure, with mandatory inspection on withdrawal or transfer (Grant Thornton summary:
  https://www.grantthornton.com.ph/insights/articles-and-updates1/tax-notes/revised-procedures-for-cancelling-permit-to-use-cash-register-machines-pos-machines-other-similar-sales-machines-generating-receiptsinvoices/).
- Replacing a broken PC probably means cancelling the old PTU and registering a new one, with a new MIN. A disk-for-disk swap on a "cloned"
  machine changes the HDD serial printed on invoices (interpretation).
- Keeping a pad of ATP manual invoices as a fallback is common practice. We found no 2026 text that mandates it for POS users.

### [C] Unknown / needs confirmation
- Whether RR 11-2004's notice and approval rules survive in current form, and how they interact with RMC 69-2020.
- Whether restoring from backup to replacement hardware may continue the same invoice series and grand total, or needs a new PTU and series.
- Whether a standby or backup machine needs its own PTU. RMO 12-2012 mentions eSales for "stand-by or back-up units", implying yes.

---

## Merchant profile questions (facts that change the rules)

1. Is the merchant VAT-registered or non-VAT? What is its COR registration (tax types, RDO, branch code)?
2. What are its annual gross sales: below PHP 3M (Micro) or PHP 3M to below 20M (Small)? Is it near the VAT threshold?
3. For an individual: has it elected the 8% income tax option, or graduated rates plus 3% percentage tax?
4. Is it a registered BMBE (RA 9178)? Is it a CDA-registered cooperative?
5. Does it sell online (Facebook, marketplaces, delivery apps)? If yes, the "e-commerce" e-invoice mandate may apply unless it is Micro.
6. Does it sell medicines or OTC remedies? Baby milk, food, supplements or diapers? Which BNPC items does it carry?
7. Does it sell to businesses: VAT-registered buyers with sales of PHP 1,000 or more, or buyers that withhold CWT (top withholding agents, government)?
8. Does it extend credit (utang or charge sales) and collect later, so that it needs supplementary receipts?
9. How many terminals, branches or franchise links does it have, and is there one PC or a standby unit?
10. Does it already have a PTU, CRM, POS, CAS or ATP manual invoices? What is the last OR or invoice serial?
11. What are its business-day hours, and does the business day cross midnight (Z-reading cut-off)?
12. Does it run any services through the same machine, such as e-load, bills payment, remittance or LPG refills (possible special-purpose machine or agency treatment)?
13. Does it have intermittent internet access, or none at all?
14. Has its RDO issued any local instructions on POS registration or eSales?

## Product requirements candidates

| ID | Requirement (candidate) | Source | Confidence |
|---|---|---|---|
| FIS-01 | Print the title "Invoice" (configurable descriptor), never "Official Receipt" on principal sales documents | RR 7-2024 6(A)(3),(4); RR 11-2024 | High |
| FIS-02 | Invoice header: registered name, optional trade name, "VAT Reg TIN"/"Non-VAT Reg TIN" plus TIN with 5-digit branch code, registered address, MIN, machine/HDD serial or license number | RR 7-2024 6(B)(1)-(3),(20); RMO 24-2023 | High |
| FIS-03 | Invoice body: date/time, serial, quantity, unit cost, description, total; VAT as a separate line; VATable/Exempt/Zero-rated/VAT breakdown | RR 7-2024 3(B), 6(B) | High |
| FIS-04 | Optional buyer name/address/TIN capture; enforce it for VAT invoices of PHP 1,000 or more to VAT-registered buyers | RR 7-2024 3(B)(4), 6(B)(6) | High |
| FIS-05 | Invoice footer: vendor name/address/TIN, accreditation number and dates, PTU number and date issued | RR 7-2024 6(B)(20)(d); RMO 24-2023 | High |
| FIS-06 | Non-VAT mode: "EXEMPT" and SSPT-vs-Exempt breakdown options; block any "VAT" wording for non-VAT merchants | RR 7-2024 3(D)(1), 6(B)(16)-(17) | High |
| FIS-07 | Per-item tax code (VATable / VAT-exempt / zero-rated; SSPT / exempt) driving all totals and reports | RR 7-2024; RMO 24-2023 | High |
| FIS-08 | Gap-free invoice serial of at least 6 digits, zero-padded, separate from the transaction number; a separate series per invoice type; optional reset-counter prefix | RMO 24-2023; RMC 77-2024 | High |
| FIS-09 | Non-resettable accumulated grand total of at least 12 digits with 2 decimals, plus a reset counter and Z-counter (Z-counter not incremented by reprints) | RMO 24-2023 | High |
| FIS-10 | X-reading (per cashier/shift) and Z-reading (per business day) with all required fields; block same-date transactions after Z | RMO 24-2023 II(20)-(22), IV(5)(f) | High (layout Medium) |
| FIS-11 | Daily e-journal as a single .txt file mirroring all printed documents, adjustments and readings | RMO 24-2023 II(8), IV(5)(e) | High |
| FIS-12 | Append-only activity log (user, action, values, timestamp), including admin and vendor remote actions | RMO 24-2023 IV(5)(c) | High |
| FIS-13 | No training mode in production; training builds print the mandated "not a sales invoice" text | RMO 24-2023 IV(5)(b) | High |
| FIS-14 | Reprint marked "REPRINT" with reprint date/time; stored data unchanged | RMO 24-2023; RR 7-2024 6(B)(20)(c) | High |
| FIS-15 | Void/return/refund/cancel as separate supplementary documents carrying "THIS DOCUMENT IS NOT VALID FOR CLAIM OF INPUT TAX."; no edits or deletes of issued invoices | RR 7-2024 6(B)(15); RMO 24-2023; RMC 98-2026 IV.8 | High |
| FIS-16 | Backend reports: BIR Sales Summary, SC/PWD/NAAC/Solo Parent sales books, Void report, Return/Refund report; printable on demand | RMO 24-2023 IV(5)(g) | High (layout Low) |
| FIS-17 | Discount workflow for SC/PWD/NAAC/MOV: capture ID number (and TIN if any), signature line, 20% computed on the VAT-exclusive base, VAT exemption shown | RA 9994; RA 10754; RR 7-2010; RR 7-2024 6(B)(18) | Medium |
| FIS-18 | 5% BNPC discount for SC/PWD on flagged items, without VAT exemption; PHP 125 weekly cap prompt; booklet reference field; per-store BMBE/cooperative exemption toggle | JAO 24-02 | Medium |
| FIS-19 | Solo-parent 10% plus VAT exemption on flagged child items (child under 6), with Solo Parent ID and booklet fields | RA 11861; RR 7-2024 6(B)(18) | Medium-Low |
| FIS-20 | "Less: Withholding Tax" (CWT) line, permanent or conditional | RR 6-2026; RMC 112-2026 Annex B | High (POS deadline Low) |
| FIS-21 | Non-volatile, crash-safe storage plus a verified backup/restore that preserves the series and grand total | RMO 24-2023 IV(5)(d) | High |
| FIS-22 | Retain all fiscal data and the e-journal for at least 5 years (configurable longer), readable at the store | RR 7-2024 Sec. 4; RMO 24-2023 IV(5)(l) | High |
| FIS-23 | Monthly eSales export per MIN (VATable net / zero-rated / exempt / SSPT, last invoice number) | RMO 12-2012 | Low (status unknown) |
| FIS-24 | Architecture keeps an e-invoice JSON export and push queue possible (EIS Unique ID) for later waves | RR 11-2025; RR 26-2025; RMO 24-2023 IV(5)(j),(m) | Medium |
| FIS-25 | Manual-invoice fallback register: record ATP manual invoice numbers used during downtime and reflect them as backend adjustments | RMO 24-2023; RMC 98-2026 IV.11 | Medium |
| FIS-26 | Machine lifecycle: support last-day Z, backend report and last-invoice reprint for PTU cancellation; grand-total reset only on cancellation | Citizen's Charter 2026 svc 21; RMO 24-2023 | Medium |
| FIS-27 | Non-VAT aggregate rule: if sub-PHP 500 sales are not individually invoiced, produce an end-of-day aggregate invoice (default: invoice every sale) | RR 7-2024 6(A)(2); RMC 77-2024 | Medium |
| FIS-28 | Version and enhancement control: identify each build; treat database, report or feature changes as possible "major enhancements" needing re-accreditation | RMO 24-2023 | High |
| FIS-29 | Store-level fiscal profile (VAT status, size class, BMBE, PTU/MIN, accreditation data, RDO) captured at setup and printed or used everywhere | Derived from all of the above | High |
| FIS-30 | Personal data (IDs, signatures, buyer TINs) access-controlled and retained per policy | RA 10173 (interpretation) | Medium |

## Open items for qualified review

1. E-invoice mandate scope: is a Small-class retailer using an accredited POS covered by RR 11-2025 Sec. 3(A)(4) "other invoicing software" (due 2026-12-31), or only by the later POS wave? Also confirm Micro exemption for pilot merchants.
2. If a pilot merchant sells online, confirm whether it is an "e-commerce" taxpayer under RR 11-2025 Sec. 3(C).
3. Obtain current RMO 24-2023 annexes (A, B, C, D-1, D-2, E-1 to E-5, F) and any later amendments; confirm the accreditation validity term.
4. Confirm whether eSales monthly reporting (RMO 12-2012) is active for new PTUs in 2026, and its format.
5. Confirm the CWT field deadline for POS systems outside the e-invoice mandate (secondary sources say 2027-03-31; RMC 112-2026 body not read).
6. Confirm the consolidated RR 7-2024 Sec. 6(B) item list after RR 6-2026 (item 22 implies another amendment).
7. Confirm discount mechanics: 20% SC/PWD on VAT and non-VAT sellers; 5% BNPC on VATable items; solo-parent 10% plus VAT exemption. Identify the BIR regulations for PWD and solo-parent tax treatment.
8. Confirm whether non-drugstore retailers selling OTC remedies must grant the SC/PWD 20%, and whether BMBEs are exempt from it.
9. Confirm machine replacement, restore-from-backup and standby-unit rules (new PTU or MIN? continue the series?) and the RR 11-2004 vs RMC 69-2020 procedures.
10. Confirm "cloned machine" identifiers for a Windows PC (HDD/SSD serial vs software license number).
11. Confirm retention: is 5 years enough for POS e-journals, or advise longer given NIRC Secs. 203 and 222?
12. Confirm whether a backup manual ATP invoice pad is required for POS users.
13. Confirm the CPI-adjusted invoice threshold if it is revised in 2027.
14. Confirm BMBE tax treatment (RA 9178, RR 9-2003) and the effect of the 8% option on invoice and report breakdowns.

## Research notes
- RR 11-2025, RR 26-2025 and RR 11-2024 were read by OCR of the BIR-hosted scans.
- RR 11-2025's signature date reads as February 2025 on the stamp, while secondary sources say 2025-02-27; we treat the exact date as unverified.
- RR 26-2025 is dated 2025-09-05 (BIR records stamp 2025-10-16), which explains the conflicting dates in secondary sources.
- The BIR website's service pages are JavaScript-rendered. The 2026 Citizen's Charter PDF was used instead.
- Document numbers cited only from secondary sources (RMC 110-2026, RMC 69-2020, RMC 38-2012, RR 9-2009, RR 5-2014, RR 9-2003) are labelled [B] and were not read in full.
