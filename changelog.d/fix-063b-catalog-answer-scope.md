### Fixed

- A simple equipment question that names the car in the other language, such as "לפולו GTI הזאת יש סאנרוף?" on a Polo whose registry name is `POLO`, is answered from the registry with no model call. Only the car's own make and model spellings count, so a question about another model still goes to the assistant (063B B1).
- An answer sentence that says the roof opens or is panoramic, or that an alcohol interlock is installed, while citing only the catalog flag, is removed and the answer becomes partial; wording that says the registry does not tell, and a detail a document or the seller states, stay (063B, 063D V05 and V16).
